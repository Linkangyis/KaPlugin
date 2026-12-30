import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { Input, BufferSource, ALL_FORMATS, EncodedPacketSink } from 'mediabunny';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'actual main/MCP/playback/check/media share all three original one-drive composed board products',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'unified-composed-main',
      '/__unified_composed',
      '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({
        channel: 'msedge',
        headless: true,
        args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      });
      const page = await browser.newPage({ viewport: { width: 1550, height: 1000 } });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.stack ?? error.message));
      page.on('crash', () => errors.push('renderer crash'));
      await page.addInitScript(() => {
        (window as any).__name = (value: unknown) => value;
        localStorage.removeItem('kap-editor-workspace-v1');
      });
      await page.goto(server.url);
      await page.waitForFunction(() => !!(window as any).kapEditor, undefined, {});
      // Build genuine source Parts inside Edge too; no Node-native failure is
      // reclassified as a browser/geometry pass and no transient drive is saved.
      const result = await page.evaluate(async () => {
        const fp = '/test/fixtures/composed-project.ts';
        const rp = '/src/mechanics/unified-runtime.ts';
        const cp = '/src/mechanics/unified-inspection.ts';
        const mp = '/src/io/mechanism-media.ts';
        const vp = '/src/io/video-export.ts';
        const { composedProject } = await import(fp);
        const { prepareIsolatedUnifiedMechanismRuntime } = await import(rp);
        const { inspectUnifiedMechanism, hasCompleteMechanismMaterialCertificate } = await import(cp);
        const { mechanismVideoDefaultRange, mechanismMotionEnvelope } = await import(mp);
        const { exportAssemblyVideo } = await import(vp);
        const app = (window as any).kapEditor;
        const rows: any[] = [];
        for (const kind of ['rack', 'cam', 'four-bar']) {
          const source = await composedProject(kind);
          await app.execute('kap_project_import_data', { project: source }, 'mcp');
          const project = app.engine.activeProject;
          const id = project.mechanics.mechanisms[0].id;
          const args = { projectId: project.id, expectedRevision: project.revision };
          const before = JSON.stringify(project);
          const allIds = project.parts.map((part: any) => part.id);
          const runtime = await prepareIsolatedUnifiedMechanismRuntime(
            app.engine.getGeometryProject(project.id),
            id,
          );
          const zero = runtime.reset();
          const targetAngle = kind === 'rack' ? -0.8 : 0.4;
          const envelope = mechanismMotionEnvelope(project, id, runtime);
          const videoRange = mechanismVideoDefaultRange(project, id, zero);
          let labelledRepeatError: number | undefined;
          let rollerRepeats: boolean | undefined;
          if (kind !== 'rack') {
            const completed = runtime.sampleAtInputAngle(4 * Math.PI);
            if (completed.inputAngleDeltaRad !== 4 * Math.PI) {
              throw new Error('Unified cycle incorrectly folded the actual input angle');
            }
            if (kind === 'four-bar') {
              labelledRepeatError = 0;
              for (const [partId, initial] of zero.poses) {
                const final = completed.poses.get(partId);
                if (!final) {
                  throw new Error('Complete cycle omitted an actual Part');
                }
                labelledRepeatError = Math.max(
                  labelledRepeatError,
                  ...initial.position.map((value: number, i: number) => Math.abs(value - final.position[i])),
                );
                const dot = initial.quaternion.reduce(
                  (sum: number, value: number, i: number) => sum + value * final.quaternion[i],
                  0,
                );
                labelledRepeatError = Math.max(labelledRepeatError, Math.abs(1 - Math.abs(dot)));
              }
            } else {
              const initial = zero.poses.get('CAM-FREE-WHEEL');
              const final = completed.poses.get('CAM-FREE-WHEEL');
              const dot = initial.quaternion.reduce(
                (sum: number, value: number, i: number) => sum + value * final.quaternion[i],
                0,
              );
              rollerRepeats = Math.abs(1 - Math.abs(dot)) < 1e-8;
            }
          }
          const sampled = await app.execute(
            'kap_mechanism_sample',
            { ...args, mechanismId: id, inputAngleDeltaRad: targetAngle, partIds: allIds },
            'mcp',
          );
          await app.execute(
            'kap_mechanism_playback_start',
            { ...args, mechanismId: id, direction: 'reverse' },
            'mcp',
          );
          await app.execute(
            'kap_mechanism_playback_seek',
            { ...args, inputAngleDeltaRad: targetAngle },
            'mcp',
          );
          const status = await app.execute(
            'kap_mechanism_playback_status',
            { ...args, partIds: allIds },
            'mcp',
          );
          const state = app.mechanismPlayback.state;
          const sameBoundary =
            JSON.stringify(sampled.boundaryInputs) === JSON.stringify(status.boundaryInputs) &&
            JSON.stringify(status.boundaryInputs) === JSON.stringify(state.sample.boundaryInputs);
          let maximumPoseDifference = 0;
          sampled.poses.forEach((pose: any, i: number) => {
            const current = status.partPoses[i];
            maximumPoseDifference = Math.max(
              maximumPoseDifference,
              ...pose.position.map((value: number, j: number) => Math.abs(value - current.position[j])),
            );
            const dot = pose.quaternion.reduce(
              (sum: number, value: number, j: number) => sum + value * current.quaternion[j],
              0,
            );
            maximumPoseDifference = Math.max(maximumPoseDifference, Math.abs(1 - Math.abs(dot)));
          });
          let rejectedUnchanged = true;
          let negativeTimePreview = false;
          if (kind === 'rack') {
            const previous = JSON.stringify(app.mechanismPlayback.state);
            try {
              await app.execute('kap_mechanism_playback_seek', { ...args, inputAngleDeltaRad: -1.01 }, 'mcp');
              rejectedUnchanged = false;
            } catch {
              rejectedUnchanged = previous === JSON.stringify(app.mechanismPlayback.state);
            }
            negativeTimePreview = state.timeSec < 0;
          }
          const preview = await app.execute(
            'kap_preview_image',
            { ...args, pose: 'current', width: 480, height: 360, transparent: true },
            'mcp',
          );
          const binary = Uint8Array.from(atob(preview._mcpImage.data), (value) => value.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([binary], { type: preview._mcpImage.mimeType }));
          const pngSize = [bitmap.width, bitmap.height];
          bitmap.close();
          const readout = document.querySelector('[data-mt=cycle]')!.textContent;
          await app.execute('kap_mechanism_playback_reset', args, 'mcp');
          const isolatedStillAlive =
            !runtime.disposed && runtime.sampleAtInputAngle(targetAngle).poses.size === project.parts.length;
          const check = await inspectUnifiedMechanism(app.engine.getGeometryProject(project.id), id);
          const worker =
            kind === 'rack'
              ? await app.execute(
                  'kap_mechanism_check',
                  { ...args, mechanismId: id, background: false },
                  'mcp',
                )
              : undefined;
          let videoBytes: number[] | undefined;
          let decodedVideo:
            | {
                width: number;
                height: number;
                durationSec: number;
                changedPixels: number;
                frames: number;
                firstContrast: number;
                lastContrast: number;
              }
            | undefined;
          if (kind === 'rack') {
            const blob = await exportAssemblyVideo(app.engine.getGeometryProject(project.id), {
              poseMode: 'mechanism',
              mechanismId: id,
              width: 384,
              height: 288,
              fps: 24,
              bitrateMbps: 2,
            });
            videoBytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
            // Wait for an actual decoded/presented frame. loadeddata alone can
            // precede compositor presentation and draw a misleading blank frame.
            const video = document.createElement('video');
            const url = URL.createObjectURL(blob);
            const canvas = document.createElement('canvas');
            video.muted = true;
            video.style.cssText = 'position:fixed;left:0;top:0;width:384px;height:288px;z-index:9999';
            document.body.append(video);
            const presented = () =>
              new Promise<VideoFrameCallbackMetadata>((resolve, reject) => {
                const timer = setTimeout(() => {
                  video.cancelVideoFrameCallback(handle);
                  reject(new Error('Native AVC decoder did not present the requested frame'));
                }, 10000);
                const handle = video.requestVideoFrameCallback((_time, metadata) => {
                  clearTimeout(timer);
                  resolve(metadata);
                });
              });
            try {
              let first: Uint8ClampedArray | undefined;
              let last: Uint8ClampedArray | undefined;
              let frames = 0;
              const initial = presented();
              video.src = url;
              video.load();
              const initialMetadata = await initial;
              for (let i = 0; i < 8; i++) {
                const metadata =
                  i === 0
                    ? initialMetadata
                    : await (async () => {
                        const done = presented();
                        video.currentTime = i / 24 + 1e-5;
                        return done;
                      })();
                if (Math.abs(metadata.mediaTime - i / 24) > 1e-5) {
                  throw new Error('Native decoded AVC frame timestamp mismatch');
                }
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                canvas.getContext('2d')!.drawImage(video, 0, 0);
                last = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
                first ??= last;
                frames++;
              }
              if (!first || !last) {
                throw new Error('Actual AVC decoder returned no frames');
              }
              let changedPixels = 0;
              for (let i = 0; i < first.length; i += 4) {
                if (
                  Math.abs(first[i] - last[i]) +
                    Math.abs(first[i + 1] - last[i + 1]) +
                    Math.abs(first[i + 2] - last[i + 2]) >
                  40
                ) {
                  changedPixels++;
                }
              }
              const contrast = (pixels: Uint8ClampedArray) => {
                let min = Infinity;
                let max = -Infinity;
                for (let i = 0; i < pixels.length; i += 4) {
                  const value = pixels[i] + pixels[i + 1] + pixels[i + 2];
                  min = Math.min(min, value);
                  max = Math.max(max, value);
                }
                return max - min;
              };
              decodedVideo = {
                width: canvas.width,
                height: canvas.height,
                durationSec: video.duration,
                changedPixels,
                frames,
                firstContrast: contrast(first),
                lastContrast: contrast(last),
              };
            } finally {
              video.removeAttribute('src');
              video.load();
              video.remove();
              URL.revokeObjectURL(url);
              canvas.width = canvas.height = 1;
            }
          }
          runtime.dispose();
          rows.push({
            kind,
            projectId: project.id,
            mechanismId: id,
            actualParts: project.parts.length,
            actualDriveCount: project.mechanics.drives.length,
            sampled,
            status,
            sameBoundary,
            maximumPoseDifference,
            isolatedStillAlive,
            envelopeParts: envelope.partIds.length,
            videoRange,
            pngSize,
            preview: {
              ...preview,
              _mcpImage: { mimeType: preview._mcpImage.mimeType, data: preview._mcpImage.data },
            },
            negativeTimePreview,
            rejectedUnchanged,
            readout,
            labelledRepeatError,
            rollerRepeats,
            check,
            completeMaterial: hasCompleteMechanismMaterialCertificate(check),
            worker,
            videoBytes,
            decodedVideo,
            unchanged: before === JSON.stringify(app.engine.activeProject),
          });
        }
        return rows;
      });
      await mkdir('tmp/unified-composed', { recursive: true });
      for (const row of result) {
        assert.equal(row.actualDriveCount, 1);
        assert.equal(row.sampled.poses.length, row.actualParts);
        assert.equal(row.status.partPoses.length, row.actualParts);
        assert.equal(row.envelopeParts, row.actualParts);
        assert.equal(row.sameBoundary, true);
        assert.ok(row.maximumPoseDifference < 1e-10);
        assert.equal(row.isolatedStillAlive, true);
        assert.equal(row.unchanged, true);
        assert.equal(row.status.status, 'paused');
        assert.ok(row.status.shafts.every((shaft: any) => shaft.rpm === 0));
        assert.equal(row.sampled.boundaryInputs.length, 1);
        assert.equal(row.sampled.boundaryInputs[0].sourceDriveId, 'COMPOSED-SINGLE-DRIVE');
        assert.deepEqual(row.sampled.boundaryInputs[0].exactRatioToSourceDrive, {
          numerator: '-1',
          denominator: '2',
        });
        assert.deepEqual(row.sampled.boundaryInputs[0].pathMeshIds, ['COMPOSED-20-40-MESH']);
        assert.deepEqual(row.pngSize, [480, 360]);
        assert.equal(row.preview.poseMode, 'mechanism');
        assert.equal(row.preview.inputAngleDeltaRad, row.status.inputAngleDeltaRad);
        await writeFile(
          `tmp/unified-composed/${row.kind}-current.png`,
          Buffer.from(row.preview._mcpImage.data, 'base64'),
        );
        assert.equal(row.check.status, 'passed', JSON.stringify(row.check.diagnostics));
        assert.equal(row.check.g2.completeWorkingRangeCertified, true);
        assert.equal(row.completeMaterial, true);
        assert.ok(
          row.check.evidence.some(
            (e: any) =>
              e.check === 'composed-boundary' &&
              e.details.boundary.sourceDriveId === row.sampled.boundaryInputs[0].sourceDriveId,
          ),
        );
        if (row.kind === 'rack') {
          assert.deepEqual(row.status.inputWorkingRangeRad, [-1, 1]);
          assert.equal(row.status.cycleKind, 'finite');
          assert.equal(row.status.fullPoseRepeatInputTurns, null);
          assert.equal(row.status.driveCycleInputTurns, null);
          assert.ok(Math.abs(row.status.rack.positionMm - 8) < 1e-10);
          assert.equal(row.negativeTimePreview, true);
          assert.equal(row.rejectedUnchanged, true);
          assert.match(row.readout!, /有限/);
          assert.ok(Math.abs(row.videoRange[0] + 1 / (2 * Math.PI)) < 1e-12);
          assert.ok(Math.abs(row.videoRange[1] - 1 / (2 * Math.PI)) < 1e-12);
          assert.equal(row.worker.status, 'completed');
          assert.equal(row.worker.report.status, 'passed');
          assert.equal(row.worker.report.g2.completeWorkingRangeCertified, true);
          assert.equal(row.worker.report.g2.completeCycleCertified, false);
          assert.ok(row.worker.report.evidence.some((e: any) => e.check === 'composed-boundary'));
          assert.match(row.worker.message, /仍须受载物理/);
          assert.deepEqual([row.decodedVideo!.width, row.decodedVideo!.height], [384, 288]);
          assert.ok(row.decodedVideo!.changedPixels > 25);
          assert.equal(row.decodedVideo!.frames, 8);
          assert.ok(row.decodedVideo!.firstContrast > 40);
          assert.ok(row.decodedVideo!.lastContrast > 40);
          assert.ok(Math.abs(row.decodedVideo!.durationSec - 8 / 24) < 1e-5);
          const bytes = new Uint8Array(row.videoBytes!);
          const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
          try {
            const track = await input.getPrimaryVideoTrack();
            assert.ok(track);
            assert.equal(await track.getCodec(), 'avc');
            let count = 0;
            for await (const packet of new EncodedPacketSink(track).packets()) {
              assert.ok(Math.abs(packet.timestamp - count / 24) < 1e-6);
              count++;
            }
            assert.equal(count, 8);
            await writeFile('tmp/unified-composed/rack-full-negative-range.mp4', bytes);
          } finally {
            input.dispose();
          }
        } else if (row.kind === 'cam') {
          assert.equal(row.status.cycleKind, 'drive');
          assert.equal(row.status.fullPoseRepeatInputTurns, null);
          assert.equal(row.status.driveCycleInputTurns, '2');
          assert.deepEqual(row.videoRange, [0, 2]);
          assert.equal(row.check.g2.completeCycleCertified, false);
          assert.equal(row.check.g2.completeDriveCycleCertified, true);
          assert.equal(row.rollerRepeats, false);
        } else {
          assert.equal(row.status.cycleKind, 'full-pose');
          assert.equal(row.status.fullPoseRepeatInputTurns, '2');
          assert.deepEqual(row.videoRange, [0, 2]);
          assert.equal(row.check.g2.completeCycleCertified, true);
          assert.ok(row.labelledRepeatError! < 1e-10);
        }
      }
      await writeFile(
        'tmp/unified-composed/edge-unified-main.json',
        JSON.stringify(
          {
            browser: browser.version(),
            errors,
            rows: result.map(({ videoBytes, preview, ...row }) => ({
              ...row,
              videoByteLength: videoBytes?.length,
              preview: {
                ...preview,
                _mcpImage: {
                  mimeType: preview._mcpImage.mimeType,
                  base64Length: preview._mcpImage.data.length,
                },
              },
            })),
          },
          null,
          2,
        ),
      );
      await page.screenshot({ path: 'tmp/unified-composed/fourbar-main.png' });
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
