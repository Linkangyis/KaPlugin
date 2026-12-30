import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'incremental viewport paints separate committed stages, reuses resources, and rejects stale texture decodes',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'incremental-viewport',
      '/__incremental_viewport',
      '<!doctype html><html><body style="margin:0"><div id="viewport" style="width:800px;height:600px"></div></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const viewportPath = '/src/render/viewport.ts';
        const enginePath = '/src/core/engine.ts';
        const { EditorViewport } = await import(viewportPath);
        const { EditorEngine } = await import(enginePath);
        const engine = new EditorEngine();
        const projectId = (await engine.execute('kap_project_create', { name: '分层创建验证' })).id;
        const host = document.getElementById('viewport')!;
        const viewport = new EditorViewport(host, { onSelect() {}, onTransform() {} });
        viewport.setProject(engine.getProject(projectId));
        const unsubscribe = engine.subscribe(() => viewport.setProject(engine.getProject(projectId)));
        const paint = {
          frames: [] as Array<{ count: number; revision: number; hash: number }>,
          original: viewport.renderer.render.bind(viewport.renderer),
          render(scene: any, camera: any) {
            this.original(scene, camera);
            const canvas = document.createElement('canvas');
            canvas.width = 80;
            canvas.height = 60;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(viewport.renderer.domElement, 0, 0, 80, 60);
            let hash = 2166136261;
            for (const value of ctx.getImageData(0, 0, 80, 60).data) {
              hash = Math.imul(hash ^ value, 16777619);
            }
            this.frames.push({
              count: viewport.assembly.parts.size,
              revision: viewport.project.revision,
              hash,
            });
          },
        };
        viewport.renderer.render = paint.render.bind(paint);
        const first = await engine.execute('kap_part_create', {
          projectId,
          name: '底板',
          width: 50,
          height: 40,
          position: [500, 20, 0],
        });
        await viewport.presentChanges();
        const firstFrame = { ...paint.frames.at(-1)! };
        const firstPresented = { ...host.dataset };
        const firstTarget = viewport.getCamera().target;
        const firstRecord = viewport.assembly.parts.get(first.id);
        const firstGeometry = firstRecord.mesh.geometry;
        const firstTexture = firstRecord.textures[0];
        const firstLabel = viewport.labelNodes.get(first.id);
        const second = await engine.execute('kap_part_create', {
          projectId,
          name: '立板',
          width: 30,
          height: 65,
          position: [545, 33, 0],
        });
        await viewport.presentChanges(undefined, true);
        const secondFrame = { ...paint.frames.at(-1)! };
        const secondPresented = { ...host.dataset };
        const addReuse =
          viewport.assembly.parts.get(first.id) === firstRecord &&
          firstRecord.mesh.geometry === firstGeometry &&
          firstRecord.textures[0] === firstTexture &&
          viewport.labelNodes.get(first.id) === firstLabel;
        await engine.execute('kap_part_transform', {
          projectId,
          partId: first.id,
          position: [510, 20, 0],
          rotation: [0, 15, 0],
        });
        await viewport.presentChanges();
        const poseReuse =
          firstRecord.mesh.geometry === firstGeometry &&
          firstRecord.textures[0] === firstTexture &&
          firstRecord.group.position.x === 510;
        let geometryDisposals = 0;
        let edgeDisposals = 0;
        let textureDisposals = 0;
        let materialDisposals = 0;
        firstGeometry.addEventListener('dispose', () => geometryDisposals++);
        firstRecord.lines.geometry.addEventListener('dispose', () => edgeDisposals++);
        firstTexture.addEventListener('dispose', () => textureDisposals++);
        firstRecord.materials[0].addEventListener('dispose', () => materialDisposals++);
        await engine.execute('kap_profile_hole_add', {
          projectId,
          partId: first.id,
          outline: [
            [-5, -5],
            [5, -5],
            [5, 5],
            [-5, 5],
          ],
        });
        await viewport.presentChanges();
        const geometryChange =
          firstRecord.mesh.geometry !== firstGeometry && firstRecord.textures[0] === firstTexture;
        const secondRecord = viewport.assembly.parts.get(second.id);
        const secondGeometry = secondRecord.mesh.geometry;
        await engine.execute('kap_part_delete', { projectId, partId: first.id });
        await viewport.presentChanges();
        const deletion =
          !viewport.assembly.parts.has(first.id) &&
          firstRecord.group.parent === null &&
          !viewport.labelNodes.has(first.id) &&
          secondRecord.mesh.geometry === secondGeometry;
        unsubscribe();

        // Shared material / embedded image updates must invalidate every user, while late old loads cannot win.
        const utilities = {
          image(color: string) {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 8;
            const ctx = canvas.getContext('2d')!;
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 8, 8);
            return canvas.toDataURL();
          },
        };
        const red = utilities.image('#ff0000');
        const blue = utilities.image('#0000ff');
        const green = utilities.image('#00ff00');
        const imageProject = engine.getProject(projectId);
        const duplicate = structuredClone(imageProject.parts[0]);
        duplicate.id = 'image-second';
        duplicate.code = 'IMG-02';
        duplicate.position[0] += 60;
        imageProject.parts.push(duplicate);
        imageProject.materials[0].textureAssetId = 'image-shared';
        imageProject.assets = [{ id: 'image-shared', name: '共享图', mime: 'image/png', dataUrl: red }];
        imageProject.revision++;
        let texturePrototype = Object.getPrototypeOf(firstTexture);
        while (!Object.hasOwn(texturePrototype, 'dispose')) {
          texturePrototype = Object.getPrototypeOf(texturePrototype);
        }
        const disposals: string[] = [];
        const originalDispose = texturePrototype.dispose;
        texturePrototype.dispose = function () {
          if (this.image?.src) {
            disposals.push(this.image.src);
          }
          originalDispose.call(this);
        };
        viewport.setProject(imageProject);
        const newest = structuredClone(imageProject);
        newest.assets[0].dataUrl = blue;
        newest.revision++;
        viewport.setProject(newest);
        await viewport.presentChanges();
        await new Promise((resolve) => setTimeout(resolve, 30));
        const sharedImageCorrect = [...viewport.assembly.parts.values()].every(
          (record: any) => record.textures[0]?.image.src === blue,
        );
        const redDiscarded = disposals.filter((src) => src === red).length;
        const deleting = structuredClone(newest);
        deleting.assets[0].dataUrl = green;
        deleting.revision++;
        viewport.setProject(deleting);
        const removedDuringLoad = viewport.assembly.parts.get(duplicate.id);
        const removed = structuredClone(deleting);
        removed.parts.pop();
        removed.revision++;
        viewport.setProject(removed);
        await viewport.presentChanges();
        await new Promise((resolve) => setTimeout(resolve, 30));
        const pendingDeletionCorrect =
          removedDuringLoad.textures.every((texture: any) => texture === null) &&
          !viewport.assembly.parts.has(duplicate.id) &&
          disposals.filter((src) => src === green).length <= 1;

        // Non-render metadata and assembly steps use fresh project data without dropping meshes.
        const retained = viewport.assembly.parts.get(second.id);
        const metadata = structuredClone(removed);
        metadata.name = '已改名';
        metadata.revision++;
        metadata.steps = [
          {
            id: 'step-check',
            name: '放置',
            partIds: [second.id],
            duration: 1,
            direction: [0, 1, 0],
            distance: 20,
            notes: '',
          },
        ];
        viewport.setProject(metadata);
        viewport.setPlayback({ playing: false, time: 0, stepId: 'step-check' });
        await viewport.presentChanges();
        const metadataReuse =
          viewport.assembly.parts.get(second.id) === retained &&
          viewport.assembly.project.name === '已改名' &&
          retained.group.position.y === retained.part.position[1] + 20;

        // A paused/minimized animation scheduler must not hold the MCP acknowledgement forever.
        const savedRAF = window.requestAnimationFrame;
        window.requestAnimationFrame = () => 0;
        const started = performance.now();
        await viewport.presentChanges();
        const pausedSchedulerMs = performance.now() - started;
        window.requestAnimationFrame = savedRAF;
        viewport.dispose();
        texturePrototype.dispose = originalDispose;
        return {
          firstFrame,
          secondFrame,
          firstPresented,
          secondPresented,
          firstTarget,
          addReuse,
          poseReuse,
          geometryChange,
          geometryDisposals,
          edgeDisposals,
          textureDisposals,
          materialDisposals,
          deletion,
          sharedImageCorrect,
          redDiscarded,
          pendingDeletionCorrect,
          metadataReuse,
          pausedSchedulerMs,
        };
      });
      assert.equal(result.firstFrame.count, 1);
      assert.equal(result.secondFrame.count, 2);
      assert.ok(result.secondFrame.revision > result.firstFrame.revision);
      assert.notEqual(result.firstFrame.hash, result.secondFrame.hash);
      assert.equal(result.firstPresented.renderedPartCount, '1');
      assert.equal(result.secondPresented.renderedPartCount, '2');
      assert.equal(result.firstPresented.renderedRevision, String(result.firstFrame.revision));
      assert.equal(result.secondPresented.renderedRevision, String(result.secondFrame.revision));
      assert.ok(
        Math.abs(result.firstTarget[0] - 500) < 0.01,
        'First nonempty project should frame its actual geometry',
      );
      for (const key of [
        'addReuse',
        'poseReuse',
        'geometryChange',
        'deletion',
        'sharedImageCorrect',
        'pendingDeletionCorrect',
        'metadataReuse',
      ] as const) {
        assert.equal(result[key], true, key);
      }
      assert.equal(result.geometryDisposals, 1);
      assert.equal(result.edgeDisposals, 1);
      assert.equal(result.textureDisposals, 1);
      assert.equal(result.materialDisposals, 1);
      assert.ok(
        result.redDiscarded <= 2,
        'Obsolete work must be skipped before decoding or disposed after an in-flight decode',
      );
      assert.ok(
        result.pausedSchedulerMs < 1500,
        'Presentation must finish if requestAnimationFrame is paused',
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
