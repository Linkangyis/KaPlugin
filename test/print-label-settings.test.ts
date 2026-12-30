import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, type Browser } from 'playwright';
import { startBrowserTestServer } from './render-browser-harness';

test(
  'print-label settings use the real UI/MCP router, preserve legacy files, and commit with revision and rollback guarantees',
  {},
  async () => {
    const server = await startBrowserTestServer(
      'print-label-settings',
      '/__print_label_settings',
      '<!doctype html><html><body></body></html>',
    );
    let browser: Browser | undefined;
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
      const page = await browser.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => {
        // The real router imports panel CSS, which injects Vite's development
        // websocket client; this harness deliberately disables its websocket.
        if (error.message === 'WebSocket closed without opened.' && error.stack?.includes('/@vite/client')) {
          return;
        }
        pageErrors.push(error.message);
      });
      await page.goto(server.url);
      const result = await page.evaluate(async () => {
        const enginePath = '/src/core/engine.ts';
        const servicePath = '/src/io/service.ts';
        const archivePath = '/src/io/project.ts';
        const { EditorEngine } = await import(enginePath);
        const { createToolService } = await import(servicePath);
        const { zipProject, decodeProject } = await import(archivePath);
        const engine = new EditorEngine();
        const service = createToolService(
          engine,
          () => {
            throw new Error('Settings must not access a viewport');
          },
          { progress() {}, tutorialReady() {} },
        );
        const projectId = (await service.execute('kap_project_create', { name: '印刷旁注设置验证' })).id;
        const capabilities = await service.execute('kap_get_capabilities');
        const defaults = await service.execute('kap_manufacturing_get', { projectId });
        const legacy = engine.getProject(projectId);
        legacy.manufacturing = { ...defaults.manufacturing };
        delete legacy.manufacturing.partLabels;
        delete legacy.manufacturing.labelFontSizeMm;
        await service.execute('kap_project_import_data', { projectId, project: legacy });
        const afterLegacyImport = engine.getProject(projectId);
        const legacySettings = await service.execute('kap_manufacturing_get', { projectId });

        let notifications = 0;
        const unsubscribe = engine.subscribe(() => notifications++);
        const changed = await service.execute('kap_manufacturing_set', {
          projectId,
          expectedRevision: afterLegacyImport.revision,
          changes: { partLabels: false, labelFontSizeMm: 3.25 },
        });
        const saved = engine.getProject(projectId);
        const changeNotifications = notifications;
        const decoded = await decodeProject(await zipProject(saved), 'labels.kaproj');
        const restoredEngine = new EditorEngine();
        await restoredEngine.execute('kap_project_import_data', { project: decoded });
        const restored = restoredEngine.getProject(projectId);
        await service.execute('kap_history_undo', { projectId });
        const undone = await service.execute('kap_manufacturing_get', { projectId });
        await service.execute('kap_history_redo', { projectId });
        const redone = await service.execute('kap_manufacturing_get', { projectId });
        unsubscribe();

        const guard = {
          async rejected(name: string, args: Record<string, unknown>) {
            const before = JSON.stringify(engine.state);
            try {
              await service.execute(name, { projectId, ...args });
              return { code: 'NOT_REJECTED', unchanged: before === JSON.stringify(engine.state) };
            } catch (error: any) {
              return { code: error.code, unchanged: before === JSON.stringify(engine.state) };
            }
          },
        };
        const stale = await guard.rejected('kap_manufacturing_set', {
          expectedRevision: saved.revision,
          changes: { partLabels: true },
        });
        const invalid: Array<{ code: string; unchanged: boolean }> = [];
        for (const value of [1.49, 8.01, 0, -2, '2.5', null]) {
          invalid.push(
            await guard.rejected('kap_manufacturing_set', {
              changes: { partLabels: true, labelFontSizeMm: value },
            }),
          );
        }
        invalid.push(
          await guard.rejected('kap_manufacturing_set', {
            changes: { partLabels: 'yes', labelFontSizeMm: 4 },
          }),
        );
        invalid.push(
          await guard.rejected('kap_manufacturing_set', {
            changes: { partLabels: true, labelFontSizeMm: 4, unexpected: true },
          }),
        );
        const invalidProject = await guard.rejected('kap_project_update', {
          changes: { manufacturing: { ...saved.manufacturing, partLabels: true, labelFontSizeMm: 8.01 } },
        });
        const atomic = await guard.rejected('kap_batch', {
          commands: [
            {
              name: 'kap_project_update',
              args: {
                changes: { manufacturing: { ...saved.manufacturing, partLabels: true, labelFontSizeMm: 4 } },
              },
            },
            { name: 'kap_part_update', args: { partId: 'missing-part', changes: { name: '必须整批回滚' } } },
          ],
        });
        const boundaries: number[] = [];
        for (const value of [1.5, 8]) {
          await service.execute('kap_manufacturing_set', { projectId, changes: { labelFontSizeMm: value } });
          boundaries.push(
            (await service.execute('kap_manufacturing_get', { projectId })).manufacturing.labelFontSizeMm,
          );
        }
        await service.execute('kap_manufacturing_set', { projectId, changes: { sheetWidth: 610 } });
        const partial = (await service.execute('kap_manufacturing_get', { projectId })).manufacturing;
        return {
          defaults,
          afterLegacyImport,
          legacySettings,
          changed,
          saved,
          restored,
          changeNotifications,
          undone,
          redone,
          stale,
          invalid,
          invalidProject,
          atomic,
          boundaries,
          partial,
          setTool: capabilities.tools.find((tool: any) => tool.name === 'kap_manufacturing_set'),
        };
      });

      assert.equal(result.defaults.manufacturing.partLabels, true);
      assert.equal(result.defaults.manufacturing.labelFontSizeMm, 2.5);
      assert.equal(
        result.afterLegacyImport.manufacturing.partLabels,
        undefined,
        'importing an old file must not invent persisted fields',
      );
      assert.equal(result.afterLegacyImport.manufacturing.labelFontSizeMm, undefined);
      assert.equal(result.legacySettings.manufacturing.partLabels, true);
      assert.equal(result.legacySettings.manufacturing.labelFontSizeMm, 2.5);
      assert.equal(result.changed.revision, result.afterLegacyImport.revision + 1);
      assert.equal(result.changeNotifications, 1, 'setting both fields must be one history transaction');
      assert.equal(result.saved.manufacturing.partLabels, false);
      assert.equal(result.saved.manufacturing.labelFontSizeMm, 3.25);
      assert.deepEqual(
        result.restored.manufacturing,
        result.saved.manufacturing,
        'real .kaproj ZIP roundtrip preserves the controls',
      );
      assert.equal(result.undone.manufacturing.partLabels, true);
      assert.equal(result.undone.manufacturing.labelFontSizeMm, 2.5);
      assert.equal(result.redone.manufacturing.partLabels, false);
      assert.equal(result.redone.manufacturing.labelFontSizeMm, 3.25);
      assert.equal(result.redone.revision, result.saved.revision + 2);
      assert.deepEqual(result.stale, { code: 'REVISION_CONFLICT', unchanged: true });
      assert.deepEqual(
        result.invalid,
        Array.from({ length: 8 }, () => ({ code: 'INVALID_ARGUMENT', unchanged: true })),
      );
      assert.deepEqual(result.invalidProject, { code: 'INVALID_ARGUMENT', unchanged: true });
      assert.deepEqual(result.atomic, { code: 'NOT_FOUND', unchanged: true });
      assert.deepEqual(result.boundaries, [1.5, 8]);
      assert.equal(result.partial.partLabels, false, 'unrelated production edits retain disabled numbering');
      assert.equal(result.partial.labelFontSizeMm, 8);
      assert.equal(result.partial.sheetWidth, 610);
      const changes = result.setTool.inputSchema.properties.changes;
      assert.deepEqual(changes.properties.partLabels, { type: 'boolean' });
      assert.deepEqual(changes.properties.labelFontSizeMm, { type: 'number', minimum: 1.5, maximum: 8 });
      assert.ok(!changes.required.includes('partLabels') && !changes.required.includes('labelFontSizeMm'));
      const publishedCatalog = JSON.parse(
        await readFile(new URL('../public/tool-catalog.json', import.meta.url), 'utf8'),
      );
      assert.deepEqual(
        publishedCatalog.find((tool: any) => tool.name === 'kap_manufacturing_set'),
        result.setTool,
        'native MCP catalog and browser router must expose the same settings',
      );
      assert.deepEqual(pageErrors, []);
    } finally {
      await browser?.close();
      await server.close();
    }
  },
);
