import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Input, BufferSource, ALL_FORMATS, EncodedPacketSink } from 'mediabunny';

/** Goes through STDIO, native queues, the product UI and the real native file writer. */
export async function verifyAssemblyVideo({ call, page, check, outputDir, projectId }) {
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const before = await page.evaluate(() => ({
    playback: window.kapEditor.state.playback,
    revision: window.kapEditor.engine.activeProject.revision,
    camera: window.kapEditor.viewport.getCamera(),
  }));
  const videoPath = path.join(outputDir, 'observatory-assembly.mp4');
  const started = await call('kap_export_video', {
    projectId,
    background: true,
    width: 640,
    height: 360,
    fps: 30,
    bitrateMbps: 3,
    endTime: 1.2,
    outputPath: videoPath,
  });
  assert.ok(started.jobId, 'Background export must return a job ID promptly');
  let job;
  for (let attempt = 0; attempt < 600; attempt++) {
    job = await call('kap_export_video_status', { projectId, jobId: started.jobId });
    if (['completed', 'failed', 'cancelled'].includes(job.status)) {
      break;
    }
    await delay(100);
  }
  assert.equal(job.status, 'completed', JSON.stringify(job));
  const bytes = await fs.readFile(videoPath);
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  let frames = 0;
  try {
    const track = await input.getPrimaryVideoTrack();
    assert.ok(track);
    assert.equal(track.codec, 'avc');
    assert.equal(track.displayWidth, 640);
    assert.equal(track.displayHeight, 360);
    assert.ok(Math.abs((await input.computeDuration()) - 1.2) < 0.002);
    for await (const packet of new EncodedPacketSink(track).packets()) {
      assert.ok(Math.abs(packet.timestamp - frames / 30) < 0.00001);
      frames++;
    }
    assert.equal(frames, 36);
  } finally {
    input.dispose();
  }
  const preview = await page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (value) => value.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    const video = document.createElement('video');
    const wait = (name) =>
      new Promise((resolve, reject) => {
        video.addEventListener(name, resolve, { once: true });
        video.addEventListener('error', () => reject(new Error('Exported video does not decode')), {
          once: true,
        });
      });
    const loaded = wait('loadeddata');
    video.preload = 'auto';
    video.muted = true;
    video.src = url;
    document.body.append(video);
    await loaded;
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const context = canvas.getContext('2d');
    const sample = async (time) => {
      const seek = wait('seeked');
      video.currentTime = time;
      await seek;
      context.drawImage(video, 0, 0, 160, 90);
      const pixels = context.getImageData(0, 0, 160, 90).data;
      let nonwhite = 0;
      let hash = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 230 || pixels[i + 1] < 230 || pixels[i + 2] < 230) {
          nonwhite++;
        }
        hash = (Math.imul(hash, 31) + pixels[i] + pixels[i + 1] * 3 + pixels[i + 2] * 7) | 0;
      }
      return { nonwhite, hash };
    };
    try {
      return { first: await sample(0.001), last: await sample(1.15) };
    } finally {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(url);
    }
  }, bytes.toString('base64'));
  assert.ok(preview.first.nonwhite > 40 && preview.last.nonwhite > 40);
  assert.notEqual(preview.first.hash, preview.last.hash);
  const cancelledPath = path.join(outputDir, 'video-cancelled-must-not-exist.mp4');
  const pending = call(
    'kap_export_video',
    { projectId, width: 1280, height: 720, fps: 60, outputPath: cancelledPath },
    'VIDEO_CANCELLED',
  );
  await page.waitForFunction(() =>
    document.querySelector('.physics-progress[data-progress-kind=export]:not([hidden]) [data-cancel-export]'),
  );
  const cancelStart = Date.now();
  const cancelled = await call('kap_export_video_cancel', { projectId });
  assert.equal(cancelled.cancelled, 1);
  assert.ok(Date.now() - cancelStart < 5000, 'Cancel must not wait behind the video export');
  await pending;
  await assert.rejects(fs.access(cancelledPath));
  const after = await page.evaluate(() => ({
    playback: window.kapEditor.state.playback,
    revision: window.kapEditor.engine.activeProject.revision,
    camera: window.kapEditor.viewport.getCamera(),
  }));
  assert.deepEqual(after, before, 'Both exports leave the live model, playback and camera unchanged');
  check(
    'MCP background MP4 produces 36 decodable frames at 30 fps; status/cancel bypass ongoing export; cancelled video writes no file',
    { path: videoPath, bytes: bytes.length, frames, preview },
  );
}
