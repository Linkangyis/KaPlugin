/** Isolated real WebView2 timeline benchmark. Never writes the source project. */
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';

const option = (name, fallback) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const executable = path.resolve(option('--executable', 'D:/XListCom/KaPluginUserApp/KaPluginEditor.exe'));
const staticDir = option('--static-dir', undefined);
const source = path.resolve(option('--source', 'tmp/export-save-repro/source-copy.json'));
const reportPath = path.resolve(option('--report', 'test/timeline-performance-report.json'));
const inputs = Number(option('--inputs', '5'));
const playbackSeconds = Number(option('--playback-seconds', '0'));
const videoSeconds = Number(option('--video-seconds', '0'));
if (!Number.isFinite(videoSeconds) || videoSeconds < 0 || videoSeconds > 30) {
  throw new Error('--video-seconds must be 0–30');
}
if (!Number.isFinite(playbackSeconds) || playbackSeconds < 0 || playbackSeconds > 30) {
  throw new Error('--playback-seconds must be 0–30');
}
if (!Number.isInteger(inputs) || inputs < 1 || inputs > 1000) {
  throw new Error('--inputs must be 1–1000');
}
const runDir = path.resolve('tmp/timeline-performance', new Date().toISOString().replace(/[:.]/g, '-'));
const dataDir = path.join(runDir, 'data');
const report = {
  startedAt: new Date().toISOString(),
  executable,
  staticDir: staticDir ? path.resolve(staticDir) : null,
  source,
  runDir,
  inputs,
  passed: false,
  errors: [],
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, label) {
  for (let index = 0; index < 600; index++) {
    try {
      const result = await fn();
      if (result) {
        return result;
      }
    } catch {}
    await delay(100);
  }
  throw new Error(label);
}
async function port() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const result = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return result;
}
let host;
let browser;
try {
  await fs.mkdir(dataDir, { recursive: true });
  const debugPort = await port();
  const sourceStat = await fs.stat(source);
  report.sourceBytes = sourceStat.size;
  host = spawn(
    executable,
    ['--data-dir', dataDir, ...(staticDir ? ['--static-dir', path.resolve(staticDir)] : [])],
    {
      cwd: path.dirname(executable),
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${debugPort}`,
      },
    },
  );
  await until(
    async () => (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok,
    'Isolated native WebView2 did not start',
  );
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const session = await until(
    async () => JSON.parse(await fs.readFile(path.join(dataDir, 'session.json'), 'utf8')),
    'Native session unavailable',
  );
  const page = await until(
    () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => page.url().startsWith(session.baseUrl)),
    'Native editor page unavailable',
  );
  page.setDefaultTimeout(60000);
  page.on('pageerror', (error) => report.errors.push(error.message));
  await page.waitForFunction(() => !!window.kapEditor?.execute);
  await page.locator('#startup-loading').waitFor({ state: 'detached' });
  await until(async () => {
    const response = await fetch(session.baseUrl + '/__kap/status', {
      headers: { Authorization: 'Bearer ' + session.token },
    });
    return (await response.json()).frontendConnected;
  }, 'Native frontend did not finish connecting');
  const loaded = await page.evaluate(async (sourcePath) => {
    const editor = window.kapEditor;
    const result = await editor.execute('kap_project_open', { inputPath: sourcePath });
    await editor.viewport.presentChanges();
    return { projectId: result.projectId, revision: result.revision };
  }, source);
  await delay(1600);
  await page.evaluate(
    ({ projectId, count }) => {
      const editor = window.kapEditor;
      const clone = window.structuredClone;
      const decode = window.atob;
      const execute = editor.service.execute;
      const metric = {
        projectId,
        count,
        commands: 0,
        largeClones: 0,
        decodes: 0,
        timelineRebuilds: 0,
        frames: 0,
        active: true,
      };
      window.timelineMetric = metric;
      Object.assign(window, {
        structuredClone(value, options) {
          if (
            value?.projects?.some((project) =>
              project.assets?.some((asset) => asset.dataUrl?.length > 100000),
            ) ||
            value?.assets?.some((asset) => asset.dataUrl?.length > 100000)
          ) {
            metric.largeClones++;
          }
          return clone(value, options);
        },
        atob(value) {
          metric.decodes++;
          return decode(value);
        },
      });
      Object.assign(editor.service, {
        async execute(name, args) {
          if (name === 'kap_playback_set') {
            metric.commands++;
          }
          return execute.call(editor.service, name, args);
        },
      });
      new MutationObserver((records) => {
        metric.timelineRebuilds += records.filter(
          (record) => record.type === 'childList' && record.target.id === 'timeline-lanes',
        ).length;
      }).observe(document.querySelector('#timeline-lanes'), { childList: true });
      const frame = () => {
        if (!metric.active) {
          return;
        }
        metric.frames++;
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    },
    { projectId: loaded.projectId, count: inputs },
  );
  report.metrics = await page.evaluate(async (count) => {
    const slider = document.querySelector('#scrubber');
    const started = performance.now();
    const finalTime = Math.min(+slider.max, 2.5);
    slider.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
    for (let index = 1; index <= count; index++) {
      slider.value = String((finalTime * index) / count);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    slider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const history = await window.kapEditor.execute('kap_history_get', {
      projectId: window.timelineMetric.projectId,
    });
    const elapsedMs = performance.now() - started;
    const time = +slider.value;
    window.timelineMetric.active = false;
    return {
      ...window.timelineMetric,
      elapsedMs,
      actualTime: time,
      expectedTime: finalTime,
      revision: history.revision,
      historyEntries: history.undo.length,
    };
  }, inputs);
  if (playbackSeconds) {
    report.playback = await page.evaluate(async (seconds) => {
      const editor = window.kapEditor;
      const metric = window.timelineMetric;
      await editor.execute('kap_playback_set', {
        projectId: metric.projectId,
        changes: { playing: false, time: 0, stepId: null },
      });
      const initial = {
        clones: metric.largeClones,
        decodes: metric.decodes,
        rebuilds: metric.timelineRebuilds,
      };
      const times = [];
      let frames = 0;
      let active = true;
      const frame = () => {
        if (active) {
          frames++;
          requestAnimationFrame(frame);
        }
      };
      const unsubscribe = editor.engine.subscribeTransient((snapshot) => {
        if (snapshot.command === 'kap_playback_set' && snapshot.playback.playing) {
          times.push(performance.now());
        }
      });
      const start = performance.now();
      requestAnimationFrame(frame);
      await editor.execute('kap_playback_set', {
        projectId: metric.projectId,
        changes: { playing: true, time: 0, stepId: null },
      });
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      active = false;
      const elapsed = (performance.now() - start) / 1000;
      await editor.execute('kap_playback_set', { projectId: metric.projectId, changes: { playing: false } });
      unsubscribe();
      return {
        elapsedSeconds: elapsed,
        displayFrames: frames,
        poseUpdates: times.length,
        poseFps: times.length / elapsed,
        displayFps: frames / elapsed,
        cadenceRatio: times.length / frames,
        largeClones: metric.largeClones - initial.clones,
        decodes: metric.decodes - initial.decodes,
        timelineRebuilds: metric.timelineRebuilds - initial.rebuilds,
      };
    }, playbackSeconds);
  }
  if (videoSeconds) {
    const outputPath = path.join(runDir, 'native-assembly.mp4');
    const started = Date.now();
    const saved = await page.evaluate(
      async ({ projectId, seconds, outputPath }) =>
        window.kapEditor.execute('kap_export_video', {
          projectId,
          width: 1280,
          height: 720,
          fps: 60,
          bitrateMbps: 12,
          endTime: seconds,
          outputPath,
        }),
      { projectId: loaded.projectId, seconds: videoSeconds, outputPath },
    );
    const metadata = JSON.parse(
      execFileSync(
        'D:/ffmpeg/bin/ffprobe.exe',
        [
          '-v',
          'error',
          '-count_frames',
          '-show_entries',
          'stream=codec_name,width,height,r_frame_rate,nb_read_frames,duration',
          '-show_entries',
          'format=duration,size',
          '-of',
          'json',
          outputPath,
        ],
        { windowsHide: true, encoding: 'utf8' },
      ),
    );
    execFileSync('D:/ffmpeg/bin/ffmpeg.exe', ['-v', 'error', '-i', outputPath, '-f', 'null', '-'], {
      windowsHide: true,
      stdio: 'pipe',
    });
    const stream = metadata.streams[0];
    if (
      stream.codec_name !== 'h264' ||
      stream.width !== 1280 ||
      stream.height !== 720 ||
      stream.r_frame_rate !== '60/1' ||
      +stream.nb_read_frames !== Math.ceil(videoSeconds * 60) ||
      Math.abs(+metadata.format.duration - videoSeconds) > 0.02
    ) {
      throw new Error('Native video metadata mismatch: ' + JSON.stringify(metadata));
    }
    report.video = { saved, metadata, elapsedMs: Date.now() - started, allFramesDecoded: true };
  }
  report.passed =
    report.metrics.actualTime === report.metrics.expectedTime &&
    report.metrics.revision === loaded.revision &&
    report.errors.length === 0 &&
    (!report.playback ||
      (report.playback.cadenceRatio >= 0.7 &&
        report.playback.largeClones === 0 &&
        report.playback.decodes === 0 &&
        report.playback.timelineRebuilds === 0));
  console.log(
    JSON.stringify(
      {
        passed: report.passed,
        sourceBytes: report.sourceBytes,
        ...report.metrics,
        playback: report.playback,
        video: report.video,
      },
      null,
      2,
    ),
  );
  if (!report.passed) {
    throw new Error('Native timeline final state mismatch');
  }
} catch (error) {
  report.errors.push(String(error.stack || error));
  process.exitCode = 1;
} finally {
  // Only this script's process and uniquely named data directory are affected.
  await browser?.close().catch(() => {});
  if (host && host.exitCode === null) {
    host.kill();
  }
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));
}
