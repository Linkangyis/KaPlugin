import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startBrowserTestServer } from './render-browser-harness';

const html =
  '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>';
const directory = join(process.cwd(), 'tmp', 'mechanism-guides');
function monitor(page: Page, origin: string) {
  const application: string[] = [];
  const infrastructure: string[] = [];
  page.on('pageerror', (error) => {
    const stack = error.stack ?? error.message;
    if (error.message === 'WebSocket closed without opened.' && stack.includes(origin + '/@vite/client:')) {
      infrastructure.push(stack);
    } else {
      application.push(stack);
    }
  });
  return { application, infrastructure };
}
async function collectRejections(page: Page, origin: string, errors: ReturnType<typeof monitor>) {
  const records = await page.evaluate(
    () => ((window as any).__kapGuideRejections ?? []) as Array<{ message: string; stack: string }>,
  );
  for (const record of records) {
    const target =
      record.message === 'WebSocket closed without opened.' &&
      record.stack.includes(origin + '/@vite/client:')
        ? errors.infrastructure
        : errors.application;
    if (!target.includes(record.stack)) {
      target.push(record.stack);
    }
  }
}
const near = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);

async function inspectGuides(page: Page) {
  return page.evaluate(async () => {
    const e = (window as any).kapEditor;
    const v = e.viewport;
    const modulePath = '/node_modules/three/build/three.module.js';
    const T = await import(modulePath);
    await v.whenReady();
    const bindings = v.mechanismGuides.bindings.map((binding: any) => {
      const actual = v.assembly.parts.get(binding.partId);
      const vertices = binding.group.children
        .filter((child: any) => child.isLine)
        .map((child: any) => {
          const local = new T.Vector3().fromBufferAttribute(child.geometry.getAttribute('position'), 0);
          const world = local.clone().applyMatrix4(child.matrixWorld);
          const expected = local.clone().applyMatrix4(actual.group.matrixWorld);
          return {
            local: local.toArray(),
            world: world.toArray(),
            expected: expected.toArray(),
            error: world.distanceTo(expected),
          };
        });
      return {
        partId: binding.partId,
        profileId: binding.group.userData.profileId,
        shaftId: binding.group.userData.shaftId,
        matrix: binding.group.matrix.toArray(),
        actualMatrix: actual.group.matrixWorld.toArray(),
        visible: binding.group.visible,
        vertices,
      };
    });
    const meshes = v.mechanismGuides.meshes.map((mesh: any) => {
      const a = v.assembly.parts.get(mesh.a.partId);
      const b = v.assembly.parts.get(mesh.b.partId);
      const ca = new T.Vector3().setFromMatrixPosition(a.group.matrixWorld);
      const cb = new T.Vector3().setFromMatrixPosition(b.group.matrixWorld);
      if (mesh.b.rack) {
        cb.copy(ca).applyMatrix4(b.group.matrixWorld.clone().invert());
        cb.y = cb.z = 0;
        cb.applyMatrix4(b.group.matrixWorld);
      }
      const attribute = mesh.line.geometry.getAttribute('position');
      const actualA = new T.Vector3().fromBufferAttribute(attribute, 0);
      const actualB = new T.Vector3().fromBufferAttribute(attribute, 1);
      const axis = new T.Vector3(0, 0, 1).transformDirection(a.group.matrixWorld);
      const planar = cb.clone().sub(ca);
      const distance = planar.addScaledVector(axis, -planar.dot(axis)).length();
      const contact = ca
        .clone()
        .addScaledVector(planar.normalize(), (mesh.internal ? -1 : 1) * mesh.a.pitchRadiusMm)
        .addScaledVector(axis, a.part.thickness / 2 + 0.6);
      return {
        id: mesh.id,
        aPartId: a.part.id,
        bPartId: b.part.id,
        rack: !!mesh.b.rack,
        internal: mesh.internal,
        line: attribute.array.slice().toString(),
        centerError: Math.max(actualA.distanceTo(ca), actualB.distanceTo(cb)),
        zoneError: mesh.zone.position.distanceTo(contact),
        zone: mesh.zone.position.toArray(),
        distance,
        label: mesh.label?.textContent,
      };
    });
    return {
      summary: v.getMechanismGuides(),
      bindings,
      meshes,
      geometry: [...v.assembly.parts.values()].map((record: any) => ({
        id: record.part.id,
        uuid: record.mesh.geometry.uuid,
      })),
      source: JSON.stringify(e.engine.activeProject),
      preview: v.getMechanismPreview(),
    };
  });
}

/** Locate an exposed REAL input-body surface with the same nearest-hit rule as
 * the app. Camera orientation is a view operation; no Part is moved/hidden. */
async function inputArc(page: Page, delta: number, surface: 'profile' | 'shaft-board' = 'profile') {
  return page.evaluate(
    async ({ delta, surface }) => {
      const e = (window as any).kapEditor;
      const v = e.viewport;
      const p = e.engine.activeProject;
      const m = p.mechanics.mechanisms.find((m: any) => m.id === e.mechanismPlayback.state.mechanismId);
      const drive = p.mechanics.drives.find((d: any) => m.driveIds.includes(d.id));
      const shaft = p.mechanics.shafts.find((s: any) => s.id === drive.shaftId);
      const body = p.mechanics.bodies.find((b: any) => b.id === shaft.bodyId);
      const reference = v.assembly.parts.get(body.referencePartId);
      const modulePath = '/node_modules/three/build/three.module.js';
      const T = await import(modulePath);
      const center = new T.Vector3(...shaft.axis.originMm).applyMatrix4(reference.group.matrixWorld);
      const axis = new T.Vector3(...shaft.axis.axisUnit).transformDirection(reference.group.matrixWorld);
      const u = new T.Vector3(...shaft.axis.zeroDirectionUnit).transformDirection(
        reference.group.matrixWorld,
      );
      const w = axis.clone().cross(u).normalize();
      const allowed = new Set(
        surface === 'shaft-board'
          ? [...shaft.journalPartIds, ...shaft.corePartIds, ...shaft.hubPartIds, ...shaft.collarPartIds]
          : p.mechanics.gears.map((gear: any) => gear.partId),
      );
      // Real bearing seats or closed collars can cover one axial view. Examine
      // both physical sides by moving the camera, without hiding any real Part.
      for (const [cameraSide, cameraSkew] of [
        [1, 0],
        [-1, 0],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        v.setCamera({
          id: 'real-input-axis',
          name: 'Actual input axis',
          projection: 'orthographic',
          position: center
            .clone()
            .addScaledVector(axis, 300 * cameraSide)
            .addScaledVector(u, 240 * cameraSkew)
            .addScaledVector(w, 100 * Math.abs(cameraSkew))
            .toArray(),
          target: center.toArray(),
          zoom: 4,
        });
        await v.whenReady();
        const box = v.renderer.domElement.getBoundingClientRect();
        const ray = new T.Raycaster();
        const objects = [...v.assembly.parts.values()]
          .filter((record: any) => record.group.visible)
          .map((record: any) => record.mesh);
        const screen = (point: any) => {
          const projected = point.clone().project(v.camera);
          return {
            x: box.left + (projected.x * 0.5 + 0.5) * box.width,
            y: box.top + (-projected.y * 0.5 + 0.5) * box.height,
          };
        };
        for (const radius of [9, 7, 12, 18, 4, 22, 26, 30, 36, 42, 48]) {
          for (let k = 0; k < 24; k++) {
            const angle = (k * Math.PI) / 12;
            const point = center
              .clone()
              .addScaledVector(u, radius * Math.cos(angle))
              .addScaledVector(w, radius * Math.sin(angle));
            const start = screen(point);
            ray.setFromCamera(
              new T.Vector2(
                ((start.x - box.left) / box.width) * 2 - 1,
                (-(start.y - box.top) / box.height) * 2 + 1,
              ),
              v.camera,
            );
            const hit = ray.intersectObjects(objects, false)[0];
            if (
              hit &&
              body.partIds.includes(hit.object.userData.partId) &&
              allowed.has(hit.object.userData.partId)
            ) {
              const path = Array.from({ length: 16 }, (_, i) =>
                screen(
                  center
                    .clone()
                    .addScaledVector(u, radius * Math.cos(angle + (delta * (i + 1)) / 16))
                    .addScaledVector(w, radius * Math.sin(angle + (delta * (i + 1)) / 16)),
                ),
              );
              if (
                [start, ...path].every(
                  (point) =>
                    point.x > box.left + 2 &&
                    point.x < box.right - 2 &&
                    point.y > box.top + 2 &&
                    point.y < box.bottom - 2,
                )
              ) {
                return {
                  start,
                  path,
                  partId: hit.object.userData.partId,
                  shaftId: shaft.id,
                  bodyId: body.id,
                  surface,
                  cameraSide,
                  cameraSkew,
                  delta,
                  before: e.mechanismPlayback.state.inputAngleDeltaRad,
                  range: e.mechanismPlayback.state.inputWorkingRangeRad,
                  radius,
                };
              }
            }
          }
        }
      }
      throw new Error('No exposed actual input ' + surface + ' Part hit from either physical shaft side');
    },
    { delta, surface },
  );
}
async function dragInput(page: Page, delta: number, surface: 'profile' | 'shaft-board' = 'profile') {
  const arc = await inputArc(page, delta, surface);
  await page.evaluate(() => {
    const controller = new AbortController();
    const records: any[] = [];
    (window as any).__inputEvents = { controller, records };
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      document.addEventListener(
        type,
        (event) => {
          const pointer = event as PointerEvent;
          const e = (window as any).kapEditor;
          const rect = e.viewport.renderer.domElement.getBoundingClientRect();
          records.push({
            type,
            x: pointer.clientX,
            y: pointer.clientY,
            angleBefore: e.mechanismPlayback.state.inputAngleDeltaRad,
            draggingBefore: !!e.viewport.inputDrag,
            viewportBox: [rect.left, rect.top, rect.width, rect.height],
            camera: e.viewport.getCamera(),
          });
        },
        { capture: true, signal: controller.signal },
      );
    }
  });
  await page.mouse.move(arc.start.x, arc.start.y);
  await page.mouse.down();
  for (const point of arc.path) {
    await page.mouse.move(point.x, point.y);
  }
  await page.mouse.up();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  const after = await page.evaluate(() => {
    const e = (window as any).kapEditor;
    return {
      input: e.mechanismPlayback.state.inputAngleDeltaRad,
      status: e.mechanismPlayback.state.status,
      preview: e.viewport.getMechanismPreview(),
      orbitEnabled: e.viewport.controls.enabled,
      dragging: !!e.viewport.inputDrag,
      events: (window as any).__inputEvents.records,
    };
  });
  await page.evaluate(() => {
    (window as any).__inputEvents.controller.abort();
    delete (window as any).__inputEvents;
  });
  return { arc, after };
}
function assertStableDrag(result: Awaited<ReturnType<typeof dragInput>>) {
  const events = result.after.events as Array<{ angleBefore: number; viewportBox: number[] }>;
  const angles = [...events.map((event) => event.angleBefore), result.after.input];
  assert.equal(
    new Set(events.map((event) => JSON.stringify(event.viewportBox))).size,
    1,
    'runtime readout must not change the viewport dimensions during a drag',
  );
  for (let i = 1; i < angles.length; i++) {
    assert.ok(
      (angles[i] - angles[i - 1]) * Math.sign(result.arc.delta) >= -1e-6,
      'a steady pointer arc must not reverse the input angle or bounce away from a travel limit',
    );
  }
}

for (const [kind, preset, partCount] of [
  ['g1', 'gear-slider', 107],
  ['internal', 'gear-internal', 35],
  ['rack', 'gear-rack', 30],
] as const) {
  test(
    `actual main ${kind} axis tree, relationship focus, world guides and native input dragging preserve board source/history`,
    {},
    async () => {
      const server = await startBrowserTestServer('guides-' + kind, '/__mechanism_guides_' + kind, html);
      let browser: Browser | undefined;
      let page: Page | undefined;
      const evidence: Record<string, unknown> = { kind, preset };
      try {
        browser = await chromium.launch({ channel: 'msedge', headless: true });
        page = await browser.newPage({ viewport: { width: 1550, height: 1000 } });
        page.setDefaultTimeout(8000);
        const errors = monitor(page, server.origin);
        evidence.errors = errors;
        evidence.browserVersion = browser.version();
        await mkdir(directory, { recursive: true });
        await page.addInitScript(() => {
          (globalThis as any).__name = (value: unknown) => value;
          localStorage.clear();
          (window as any).__kapGuideRejections = [];
          window.addEventListener('unhandledrejection', (event) => {
            const reason = event.reason;
            (window as any).__kapGuideRejections.push({
              message: reason instanceof Error ? reason.message : String(reason),
              stack: reason instanceof Error ? (reason.stack ?? reason.message) : String(reason),
            });
          });
        });
        await page.goto(server.url);
        await page.waitForFunction(() => !!(window as any).kapEditor?.mechanismTimeline, undefined, {});
        const initial = await page.evaluate(async (preset) => {
          const e = (window as any).kapEditor;
          const loaded = await e.execute('kap_load_example', { preset }, 'mcp');
          const p = e.engine.activeProject;
          const m = p.mechanics.mechanisms[0];
          const drive = p.mechanics.drives.find((d: any) => m.driveIds.includes(d.id));
          const shaft = p.mechanics.shafts.find((s: any) => s.id === drive.shaftId);
          await e.viewport.whenReady();
          const gl = e.viewport.renderer.getContext();
          const debug = gl.getExtension('WEBGL_debug_renderer_info');
          const graphics = debug
            ? {
                vendor: gl.getParameter(debug.UNMASKED_VENDOR_WEBGL),
                renderer: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
              }
            : null;
          return {
            loaded,
            graphics,
            projectId: p.id,
            revision: p.revision,
            mechanismId: m.id,
            shaftId: shaft.id,
            source: JSON.stringify(p),
            history: await e.execute('kap_history_get', { projectId: p.id }, 'mcp'),
            partIds: p.parts.map((part: any) => part.id),
            profileIds: [
              ...p.mechanics.gears.filter((g: any) => m.gearIds.includes(g.id)),
              ...(p.mechanics.g2?.internalGears ?? []).filter((g: any) =>
                (m.internalGearIds ?? []).includes(g.id),
              ),
              ...(p.mechanics.g2?.racks ?? []).filter((g: any) => (m.rackIds ?? []).includes(g.id)),
            ].map((record: any) => record.id),
            shaftIds: m.shaftIds,
            meshIds: [...m.meshIds, ...(m.internalMeshIds ?? []), ...(m.rackMeshIds ?? [])],
          };
        }, preset);
        evidence.initial = initial;
        assert.equal(initial.loaded.partCount, partCount);
        await page.locator('[data-left=mechanics]').click();
        const tree = page.locator(`[data-mechanism-tree][title="${initial.shaftId}"]`);
        const treeExpected = await tree.evaluate(
          (element) => JSON.parse((element as HTMLElement).dataset.mechanismTree!).partIds,
        );
        assert.ok(treeExpected.length > 0);
        await tree.click();
        await page.waitForFunction((ids) => {
          const actual = (window as any).kapEditor.state.selection;
          return actual.length === ids.length && ids.every((id: string) => actual.includes(id));
        }, treeExpected);
        await page.locator('.viewport-bottom [data-action=mechanism-graph]').click();
        await page.waitForSelector('[data-mechanism-graph-panel]');
        const graphTarget = page.locator(`.mg-readouts button[data-mg-focus="shaft:${initial.shaftId}"]`);
        await graphTarget.click();
        await page.waitForFunction((ids) => {
          const actual = (window as any).kapEditor.state.selection;
          return actual.length === ids.length && ids.every((id: string) => actual.includes(id));
        }, treeExpected);
        evidence.focus = { treeExpected, graphShaftId: initial.shaftId };
        await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          await e.execute(
            'kap_mechanism_playback_start',
            { projectId: data.projectId, expectedRevision: data.revision, mechanismId: data.mechanismId },
            'mcp',
          );
          e.mechanismPlayback.seekAngle(0);
          await e.viewport.whenReady();
        }, initial);
        await page.screenshot({ path: join(directory, kind + '-actual-graph.png') });
        await page.locator('#output-close').click();
        await page.waitForSelector('[data-mechanism-graph-panel]', { state: 'detached' });
        assert.equal(await page.locator('[data-mechanism-graph-panel]').count(), 0);
        await page.locator('#show-mechanism-guides').check();
        const before = await inspectGuides(page);
        evidence.before = before;
        assert.equal(before.summary.visible, true);
        assert.equal(before.summary.mechanismId, initial.mechanismId);
        assert.deepEqual(before.summary.warnings, []);
        assert.deepEqual([...before.summary.profileIds].sort(), [...initial.profileIds].sort());
        assert.deepEqual([...before.summary.shaftIds].sort(), [...initial.shaftIds].sort());
        assert.deepEqual([...before.summary.meshIds].sort(), [...initial.meshIds].sort());
        assert.ok(
          before.bindings.every(
            (binding: any) =>
              initial.partIds.includes(binding.partId) &&
              binding.visible &&
              JSON.stringify(binding.matrix) === JSON.stringify(binding.actualMatrix) &&
              binding.vertices.every((vertex: any) => vertex.error < 1e-10),
          ),
        );
        assert.ok(
          before.meshes.every(
            (mesh: any) =>
              mesh.centerError < 1e-5 &&
              mesh.zoneError < 1e-10 &&
              mesh.label.includes(mesh.distance.toFixed(2) + ' mm'),
          ),
        );
        assert.ok(
          before.bindings.some((binding: any) => binding.profileId && binding.vertices.length >= 5),
          'actual gear has pitch/base/tip/root and material-face circles',
        );
        await page.evaluate(() => {
          const e = (window as any).kapEditor;
          e.mechanismPlayback.seekAngle(0.2);
        });
        const moved = await inspectGuides(page);
        evidence.moved = moved;
        assert.ok(
          moved.bindings.every(
            (binding: any) =>
              JSON.stringify(binding.matrix) === JSON.stringify(binding.actualMatrix) &&
              binding.vertices.every((vertex: any) => vertex.error < 1e-10),
          ),
        );
        assert.ok(moved.meshes.every((mesh: any) => mesh.centerError < 1e-5 && mesh.zoneError < 1e-10));
        assert.ok(
          moved.bindings.some(
            (binding: any, index: number) =>
              binding.profileId &&
              JSON.stringify(binding.vertices[0].world) !==
                JSON.stringify(before.bindings[index].vertices[0].world),
          ),
          'world circles must follow the actual moving profile pose',
        );
        assert.deepEqual(moved.geometry, before.geometry);
        await page.screenshot({ path: join(directory, kind + '-actual-guides.png') });
        // Both directions use native pointer events on a raycast-visible real board.
        // CDP native pointer coordinates are quantized; a microradian covers their
        // subpixel round-off without changing any geometric or physical tolerance.
        await page.evaluate(() => {
          const e = (window as any).kapEditor;
          e.mechanismPlayback.seekAngle(0);
        });
        const forward = await dragInput(page, 0.3);
        evidence.forward = forward;
        assertStableDrag(forward);
        near(forward.after.input, 0.3, 1e-6);
        assert.equal(forward.after.status, 'paused');
        assert.equal(forward.after.orbitEnabled, true);
        assert.equal(forward.after.dragging, false);
        const reverse = await dragInput(page, -0.3);
        evidence.reverse = reverse;
        assertStableDrag(reverse);
        near(reverse.after.input, 0, 1e-6);
        const shaftBoard = await dragInput(page, 0.15, 'shaft-board');
        evidence.shaftBoard = shaftBoard;
        assertStableDrag(shaftBoard);
        near(shaftBoard.after.input, 0.15, 1e-6);
        assert.notEqual(shaftBoard.arc.partId, forward.arc.partId);
        await page.evaluate(() => {
          const e = (window as any).kapEditor;
          e.mechanismPlayback.seekAngle(0);
        });
        if (kind === 'rack') {
          const high = await dragInput(page, 1);
          const low = await dragInput(page, -2);
          evidence.clamps = { high, low };
          assertStableDrag(high);
          assertStableDrag(low);
          assert.equal(high.after.input, high.arc.range![1]);
          assert.equal(low.after.input, low.arc.range![0]);
          assert.ok(low.after.preview.timeSec < 0);
          await page.evaluate(() => {
            const e = (window as any).kapEditor;
            e.mechanismPlayback.seekAngle(0);
          });
        }
        // A real non-input board retains ordinary OrbitControls behavior.
        const ordinary = await page.evaluate(async () => {
          const e = (window as any).kapEditor;
          const v = e.viewport;
          const p = e.engine.activeProject;
          const m = p.mechanics.mechanisms[0];
          const drive = p.mechanics.drives.find((d: any) => m.driveIds.includes(d.id));
          const shaft = p.mechanics.shafts.find((s: any) => s.id === drive.shaftId);
          const body = p.mechanics.bodies.find((b: any) => b.id === shaft.bodyId);
          const modulePath = '/node_modules/three/build/three.module.js';
          const T = await import(modulePath);
          v.fit();
          await v.whenReady();
          const box = v.renderer.domElement.getBoundingClientRect();
          const ray = new T.Raycaster();
          const objects = [...v.assembly.parts.values()]
            .filter((record: any) => record.group.visible)
            .map((record: any) => record.mesh);
          for (let y = 0.2; y < 0.8; y += 0.05) {
            for (let x = 0.2; x < 0.8; x += 0.05) {
              ray.setFromCamera(new T.Vector2(x * 2 - 1, -y * 2 + 1), v.camera);
              const hit = ray.intersectObjects(objects, false)[0];
              if (hit && !body.partIds.includes(hit.object.userData.partId)) {
                return {
                  x: box.left + x * box.width,
                  y: box.top + y * box.height,
                  partId: hit.object.userData.partId,
                  camera: v.getCamera(),
                  angle: e.mechanismPlayback.state.inputAngleDeltaRad,
                };
              }
            }
          }
          throw new Error('No real non-input board is visible for the orbit control check');
        });
        await page.mouse.move(ordinary.x, ordinary.y);
        await page.mouse.down();
        await page.mouse.move(ordinary.x + 35, ordinary.y + 25, { steps: 10 });
        await page.mouse.up();
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const orbit = await page.evaluate(() => {
          const e = (window as any).kapEditor;
          return {
            camera: e.viewport.getCamera(),
            angle: e.mechanismPlayback.state.inputAngleDeltaRad,
            dragging: !!e.viewport.inputDrag,
          };
        });
        evidence.ordinary = { before: ordinary, after: orbit };
        assert.notDeepEqual(orbit.camera.position, ordinary.camera.position);
        assert.equal(orbit.angle, ordinary.angle);
        assert.equal(orbit.dragging, false);
        // Closed graph is disposed. Preview frames use the existing scene and no
        // engine project/asset snapshot reads, even after its real focus callback.
        await page.locator('.viewport-bottom [data-action=mechanism-graph]').click();
        await page.waitForSelector('[data-mechanism-graph-panel]');
        await page.evaluate(() => {
          (window as any).__oldGraph = document.querySelector('[data-mechanism-graph-panel]');
        });
        await page.locator('#output-close').click();
        await page.waitForSelector('[data-mechanism-graph-panel]', { state: 'detached' });
        const final = await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          const methods = ['getProject', 'getGeometryProject'];
          const counts: Record<string, number> = {};
          const saved: Record<string, any> = {};
          const removed = (window as any).__oldGraph;
          const mutations: any[] = [];
          const observer = new MutationObserver((records) => mutations.push(...records));
          observer.observe(removed, {
            childList: true,
            attributes: true,
            characterData: true,
            subtree: true,
          });
          for (const name of methods) {
            counts[name] = 0;
            saved[name] = e.engine[name];
            e.engine[name] = (...args: any[]) => {
              counts[name]++;
              return saved[name].apply(e.engine, args);
            };
          }
          try {
            for (let i = 0; i < 100; i++) {
              e.mechanismPlayback.seekAngle(i / 500);
            }
            await e.viewport.whenReady();
            return {
              counts,
              mutations: mutations.length,
              closed: !document.querySelector('[data-mechanism-graph-panel]'),
              source: JSON.stringify(e.engine.activeProject),
              history: await e.execute('kap_history_get', { projectId: data.projectId }, 'mcp'),
              geometry: [...e.viewport.assembly.parts.values()].map((record: any) => ({
                id: record.part.id,
                uuid: record.mesh.geometry.uuid,
              })),
              guideSummary: e.viewport.getMechanismGuides(),
              preview: e.viewport.getMechanismPreview(),
            };
          } finally {
            observer.disconnect();
            for (const name of methods) {
              e.engine[name] = saved[name];
            }
            delete (window as any).__oldGraph;
          }
        }, initial);
        evidence.final = final;
        assert.deepEqual(final.counts, { getProject: 0, getGeometryProject: 0 });
        assert.equal(final.mutations, 0);
        assert.equal(final.closed, true);
        assert.equal(final.source, initial.source);
        assert.deepEqual(final.history, initial.history);
        assert.deepEqual(final.geometry, before.geometry);
        assert.equal(final.preview.inputAngleDeltaRad, 0.198);
        await collectRejections(page, server.origin, errors);
        evidence.developmentToast = await page.locator('#toast').textContent();
        await mkdir(directory, { recursive: true });
        await page.screenshot({ path: join(directory, kind + '-actual-main.png') });
        await writeFile(
          join(directory, kind + '-actual-main.json'),
          JSON.stringify({ ...evidence, errors }, null, 2),
        );
        assert.deepEqual(errors.application, []);
      } catch (error) {
        await mkdir(directory, { recursive: true });
        if (page) {
          await page.screenshot({ path: join(directory, kind + '-failed.png') });
          evidence.visibleErrorText = await page
            .locator('body')
            .innerText()
            .catch(() => '(page unavailable)');
        }
        await writeFile(
          join(directory, kind + '-failed.json'),
          JSON.stringify({ ...evidence, error: String(error) }, null, 2),
        );
        throw error;
      } finally {
        await browser?.close();
        await server.close();
      }
    },
  );
}

for (const [kind, preset, partCount] of [
  ['g1', 'gear-slider', 107],
  ['internal', 'gear-internal', 35],
  ['rack', 'gear-rack', 30],
] as const) {
  test(
    `native input click ${kind}: selection and modifier clicks do not pause/seek; threshold drag and cancel do not misselect`,
    {},
    async () => {
      const server = await startBrowserTestServer('input-click-' + kind, '/__input_click_' + kind, html);
      let browser: Browser | undefined;
      let page: Page | undefined;
      const evidence: Record<string, unknown> = {
        kind,
        preset,
        scope: 'Native mouse selection/preview gesture regression only; no physics or production check.',
      };
      try {
        browser = await chromium.launch({ channel: 'msedge', headless: true, chromiumSandbox: true });
        page = await browser.newPage({ viewport: { width: 1550, height: 1000 } });
        page.setDefaultTimeout(8000);
        const errors = monitor(page, server.origin);
        evidence.errors = errors;
        await page.addInitScript('globalThis.__name=(value)=>value;localStorage.clear()');
        await page.goto(server.url, {});
        await page.waitForFunction(() => !!(window as any).kapEditor?.mechanismTimeline, undefined, {});
        const initial = await page.evaluate(async (preset) => {
          const e = (window as any).kapEditor;
          const loaded = await e.execute('kap_load_example', { preset }, 'mcp');
          const p = e.engine.activeProject;
          const m = p.mechanics.mechanisms[0];
          const drive = p.mechanics.drives.find((d: any) => m.driveIds.includes(d.id));
          const shaft = p.mechanics.shafts.find((s: any) => s.id === drive.shaftId);
          const body = p.mechanics.bodies.find((b: any) => b.id === shaft.bodyId);
          await e.execute(
            'kap_view_set',
            { projectId: p.id, changes: { tool: 'select', autoSelect: true, labels: false } },
            'mcp',
          );
          await e.execute(
            'kap_mechanism_playback_start',
            { projectId: p.id, expectedRevision: p.revision, mechanismId: m.id },
            'mcp',
          );
          await e.execute('kap_mechanism_playback_pause', { projectId: p.id }, 'mcp');
          e.mechanismPlayback.seekAngle(0.1);
          await e.execute('kap_selection_set', { projectId: p.id, partIds: [] }, 'mcp');
          const callbacks = e.viewport.callbacks;
          const probe = { starts: 0, inputs: 0, selections: 0, selected: [] as string[] };
          const start = callbacks.onMechanismInputStart;
          const input = callbacks.onMechanismInput;
          const select = callbacks.onSelect;
          callbacks.onMechanismInputStart = () => {
            probe.starts++;
            return start?.();
          };
          callbacks.onMechanismInput = (angle: number) => {
            probe.inputs++;
            return input?.(angle);
          };
          callbacks.onSelect = (ids: string[]) => {
            probe.selections++;
            probe.selected = [...ids];
            return select(ids);
          };
          (window as any).__clickProbe = probe;
          await e.viewport.whenReady();
          return {
            loaded,
            projectId: p.id,
            mechanismId: m.id,
            source: JSON.stringify(e.engine.activeProject),
            history: await e.execute('kap_history_get', { projectId: p.id }, 'mcp'),
            otherId: p.parts.find((part: any) => !body.partIds.includes(part.id)).id,
          };
        }, preset);
        evidence.initial = initial;
        assert.equal(initial.loaded.partCount, partCount);
        const resetProbe = () =>
          page!.evaluate(() =>
            Object.assign((window as any).__clickProbe, {
              starts: 0,
              inputs: 0,
              selections: 0,
              selected: [],
            }),
          );
        const read = () =>
          page!.evaluate(() => {
            const e = (window as any).kapEditor;
            return {
              probe: { ...(window as any).__clickProbe },
              selection: e.state.selection,
              angle: e.mechanismPlayback.state.inputAngleDeltaRad,
              status: e.mechanismPlayback.state.status,
              pending: !!e.viewport.inputDrag,
              started: e.viewport.inputDrag?.started ?? false,
              orbitEnabled: e.viewport.controls.enabled,
              camera: e.viewport.getCamera(),
            };
          });
        const arc = await inputArc(page, 0.25);
        evidence.inputPartId = arc.partId;
        assert.equal(
          await page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.tagName, arc.start),
          'CANVAS',
          'regression clicks must hit actual material, not a Part label',
        );
        await page.mouse.move(arc.start.x, arc.start.y);
        await page.mouse.down();
        const pressed = await read();
        evidence.pressed = pressed;
        assert.equal(pressed.pending, true);
        assert.equal(pressed.started, false);
        assert.equal(pressed.probe.starts, 0);
        assert.equal(pressed.probe.inputs, 0);
        assert.equal(pressed.angle, 0.1);
        await page.mouse.up();
        await page.waitForFunction(
          (id) =>
            (window as any).kapEditor.state.selection.length === 1 &&
            (window as any).kapEditor.state.selection[0] === id,
          arc.partId,
        );
        const clicked = await read();
        evidence.clicked = clicked;
        assert.equal(clicked.probe.starts, 0);
        assert.equal(clicked.probe.inputs, 0);
        assert.equal(clicked.probe.selections, 1);
        assert.equal(clicked.angle, 0.1);
        assert.equal(clicked.pending, false);
        assert.equal(clicked.orbitEnabled, true);
        await resetProbe();
        await page.mouse.move(arc.start.x, arc.start.y);
        await page.mouse.down();
        await page.mouse.move(arc.start.x + 2, arc.start.y + 1);
        await page.mouse.up();
        await page.evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        const jitter = await read();
        evidence.jitter = jitter;
        assert.equal(jitter.probe.starts, 0);
        assert.equal(jitter.probe.inputs, 0);
        assert.equal(jitter.probe.selections, 1);
        assert.equal(jitter.angle, 0.1);
        for (const modifier of ['Control', 'Meta', 'Shift']) {
          await page.evaluate(async (data) => {
            const e = (window as any).kapEditor;
            await e.execute(
              'kap_selection_set',
              { projectId: data.projectId, partIds: [data.otherId] },
              'mcp',
            );
          }, initial);
          await resetProbe();
          await page.keyboard.down(modifier);
          await page.mouse.click(arc.start.x, arc.start.y);
          await page.keyboard.up(modifier);
          await page.waitForFunction(
            (ids) => ids.every((id: string) => (window as any).kapEditor.state.selection.includes(id)),
            [initial.otherId, arc.partId],
          );
          const selected = await read();
          assert.equal(selected.probe.starts, 0);
          assert.equal(selected.probe.inputs, 0);
          assert.equal(selected.angle, 0.1);
          await page.keyboard.down(modifier);
          await page.mouse.click(arc.start.x, arc.start.y);
          await page.keyboard.up(modifier);
          await page.waitForFunction(
            (id) =>
              (window as any).kapEditor.state.selection.length === 1 &&
              (window as any).kapEditor.state.selection[0] === id,
            initial.otherId,
          );
        }
        await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          await e.execute(
            'kap_view_set',
            { projectId: data.projectId, changes: { autoSelect: false, tool: 'translate' } },
            'mcp',
          );
        }, initial);
        await resetProbe();
        await page.mouse.click(arc.start.x, arc.start.y);
        const noAutoSelect = await read();
        evidence.noAutoSelect = noAutoSelect;
        assert.deepEqual(noAutoSelect.selection, [initial.otherId]);
        assert.equal(noAutoSelect.probe.selections, 0);
        assert.equal(noAutoSelect.probe.starts, 0);
        assert.equal(noAutoSelect.probe.inputs, 0);
        await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          await e.execute('kap_view_set', { projectId: data.projectId, changes: { tool: 'select' } }, 'mcp');
        }, initial);
        await page.mouse.click(arc.start.x, arc.start.y);
        await page.waitForFunction((id) => (window as any).kapEditor.state.selection[0] === id, arc.partId);
        await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          await e.execute(
            'kap_view_set',
            { projectId: data.projectId, changes: { autoSelect: true } },
            'mcp',
          );
          await e.execute('kap_selection_set', { projectId: data.projectId, partIds: [data.otherId] }, 'mcp');
        }, initial);
        await resetProbe();
        const dragged = await dragInput(page, 0.25);
        const afterDrag = await read();
        evidence.dragged = { ...dragged, after: afterDrag };
        near(afterDrag.angle, 0.35, 1e-6);
        assert.equal(afterDrag.probe.starts, 1);
        assert.ok(afterDrag.probe.inputs > 0);
        assert.equal(afterDrag.probe.selections, 0);
        assert.deepEqual(afterDrag.selection, [initial.otherId]);
        assert.equal(afterDrag.pending, false);
        assert.equal(afterDrag.orbitEnabled, true);
        const interactionPage = page;
        const cancelPress = async (moving: boolean) => {
          const target = await inputArc(interactionPage, -0.15);
          await resetProbe();
          await interactionPage.mouse.move(target.start.x, target.start.y);
          await interactionPage.mouse.down();
          if (moving) {
            for (const point of target.path) {
              await interactionPage.mouse.move(point.x, point.y);
            }
          }
          const before = await read();
          await interactionPage.evaluate(() => {
            const v = (window as any).kapEditor.viewport;
            v.renderer.domElement.dispatchEvent(
              new PointerEvent('pointercancel', {
                pointerId: v.inputDrag.pointerId,
                pointerType: 'mouse',
                bubbles: true,
                cancelable: true,
              }),
            );
          });
          await interactionPage.mouse.up();
          const after = await read();
          assert.equal(after.pending, false);
          assert.equal(after.orbitEnabled, true);
          assert.equal(after.probe.selections, 0);
          assert.equal(after.angle, before.angle);
          assert.equal(after.probe.inputs, before.probe.inputs);
          assert.equal(after.probe.starts, moving ? 1 : 0);
          return { before, after };
        };
        evidence.cancelPending = await cancelPress(false);
        evidence.cancelDragging = await cancelPress(true);
        const right = await inputArc(page, 0.1);
        await resetProbe();
        const beforeRight = await read();
        await page.mouse.move(right.start.x, right.start.y);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(right.start.x + 30, right.start.y + 18, { steps: 8 });
        await page.mouse.up({ button: 'right' });
        await page.evaluate(
          () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
        );
        const afterRight = await read();
        evidence.rightOrbit = { before: beforeRight, after: afterRight };
        assert.notDeepEqual(afterRight.camera.target, beforeRight.camera.target);
        assert.equal(afterRight.angle, beforeRight.angle);
        assert.equal(afterRight.probe.starts, 0);
        assert.equal(afterRight.probe.inputs, 0);
        await page.evaluate(() => {
          const e = (window as any).kapEditor;
          e.mechanismPlayback.seekAngle(0);
        });
        const livePoint = await inputArc(page, 0.1);
        await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          await e.execute(
            'kap_mechanism_playback_start',
            { projectId: data.projectId, mechanismId: data.mechanismId, playbackRate: 0.05 },
            'mcp',
          );
        }, initial);
        await resetProbe();
        await page.mouse.click(livePoint.start.x, livePoint.start.y);
        await page.waitForTimeout(40);
        const liveClick = await read();
        evidence.liveClick = liveClick;
        assert.equal(liveClick.status, 'playing');
        assert.equal(liveClick.probe.starts, 0);
        assert.equal(liveClick.probe.inputs, 0);
        assert.ok(liveClick.angle > 0);
        const final = await page.evaluate(async (data) => {
          const e = (window as any).kapEditor;
          await e.execute('kap_mechanism_playback_pause', { projectId: data.projectId }, 'mcp');
          return {
            source: JSON.stringify(e.engine.activeProject),
            history: await e.execute('kap_history_get', { projectId: data.projectId }, 'mcp'),
          };
        }, initial);
        assert.equal(final.source, initial.source);
        assert.deepEqual(final.history, initial.history);
        await mkdir(directory, { recursive: true });
        await page.screenshot({ path: join(directory, kind + '-click-regression.png') });
        await writeFile(join(directory, kind + '-click-regression.json'), JSON.stringify(evidence, null, 2));
        assert.deepEqual(errors.application, []);
      } catch (error) {
        await mkdir(directory, { recursive: true });
        if (page) {
          await page.screenshot({ path: join(directory, kind + '-click-failed.png') });
        }
        await writeFile(
          join(directory, kind + '-click-failed.json'),
          JSON.stringify({ ...evidence, error: String(error) }, null, 2),
        );
        throw error;
      } finally {
        await browser?.close();
        await server.close();
      }
    },
  );
}
