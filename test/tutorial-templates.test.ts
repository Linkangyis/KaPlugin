import assert from 'node:assert/strict';
import test from 'node:test';
import { validateManifest, type Manifest } from '../src/extensions/api';
import { Installed, Registry } from '../src/extensions/registry';
import { EditorEngine } from '../src/core/engine';
import { createValidationDemo } from '../src/io/validation-demo';
import { decodeProject, zipProject } from '../src/io/project';
import { validateCall } from '../src/mcp/catalog';
import { sceneQuery } from '../src/mcp/scene-query';

function fixture(id = 'test.guide'): Manifest {
  return {
    id,
    name: '手册',
    publisher: 'Test',
    main: 'dist/extension.js',
    version: '1.0.0',
    engines: { kaplugin: '^0.2.3', api: '^1.4.0' },
    permissions: ['production.write', 'project.read'],
    contributes: {
      tutorialTemplates: [
        {
          id: 'book',
          title: '练习册',
          papers: [
            { id: 'square', title: '方型', widthMm: 180, heightMm: 180 },
            { id: 'long', title: '长页', widthMm: 300.25, heightMm: 110 },
          ],
          parameters: [
            { id: 'count', title: '步数', type: 'number', min: 1, max: 5, default: 2 },
            { id: 'ink', title: '颜色', type: 'color', default: '#223344' },
            { id: 'notes', title: '附注', type: 'boolean', default: true },
            {
              id: 'density',
              title: '密度',
              type: 'select',
              default: 'low',
              choices: [{ value: 'low', title: '低' }],
            },
          ],
        },
        {
          id: 'second',
          title: '第二种',
          papers: [{ id: 'single', title: '横版', widthMm: 297, heightMm: 210 }],
        },
      ],
    },
  };
}
function registered() {
  const reg = new Registry();
  for (const id of ['test.one', 'test.two']) {
    const manifest = validateManifest(fixture(id));
    reg.installed.set(
      id,
      new Installed(
        { manifest, digest: '', grants: manifest.permissions, enabled: true, trusted: true, settings: {} },
        reg,
      ),
    );
  }
  return reg;
}
test('template definitions, namespaces, grants, disabled providers, values and defaults', () => {
  const reg = registered();
  const templates = reg.tutorialTemplates();
  assert.deepEqual(
    templates.map((t) => t.id),
    ['builtin', 'test.one:book', 'test.one:second', 'test.two:book', 'test.two:second'],
  );
  const templateId = 'test.one:book';
  assert.deepEqual(reg.resolveTutorial({ templateId, parameters: { count: 5, notes: false } }).parameters, {
    count: 5,
    ink: '#223344',
    notes: false,
    density: 'low',
  });
  for (const parameters of [
    { count: 6 },
    { count: '1' },
    { ink: 'red' },
    { notes: 1 },
    { other: 7 },
    { density: 'high' },
  ] as Record<string, string | number | boolean>[]) {
    assert.throws(() => reg.resolveTutorial({ templateId, parameters }), {
      code: 'INVALID_TUTORIAL_PARAMETERS',
    });
  }
  reg.installed.get('test.one')!.info.enabled = false;
  assert.equal(reg.tutorialTemplates().length, 3);
  assert.throws(() => reg.resolveTutorial({ templateId }), { code: 'TUTORIAL_TEMPLATE_UNAVAILABLE' });
  reg.safe = true;
  assert.deepEqual(
    reg.tutorialTemplates().map((t) => t.id),
    ['builtin'],
  );
  assert.equal(reg.tutorialTemplates(true).filter((t) => !t.available).length, 4);
});
test('reject undeclared providers and invalid template manifests before drawing', () => {
  for (const invalid of [
    { permissions: ['production.write'] },
    { main: undefined },
    { permissions: ['project.read'] },
  ]) {
    assert.throws(() => validateManifest({ ...fixture(), ...invalid }));
  }
  for (const change of [
    { id: 'second' },
    { command: 'java' },
    { paper: 'A4' },
    { papers: undefined },
    { papers: [] },
    { papers: [{ id: 'x', title: '', widthMm: 150, heightMm: 120 }] },
    { papers: [{ id: 'x', title: 'x', widthMm: Infinity, heightMm: 120 }] },
    { papers: [{ id: 'bad id', title: 'x', widthMm: 150, heightMm: 120 }] },
    { papers: [{ id: 'x', title: 'x', widthMm: 0, heightMm: 120 }] },
    { papers: [{ id: 'x', title: 'x', widthMm: 80, heightMm: -120 }] },
    {
      papers: [
        { id: 'x', title: 'x', widthMm: 120, heightMm: 120 },
        { id: 'x', title: 'y', widthMm: 50, heightMm: 75 },
      ],
    },
    { settingsView: 'missing' },
    { parameters: [{ type: 'number', id: 'n', title: '测试', default: 0, min: 1 }] },
    { parameters: [{ type: 'select', id: 'n', title: '测试', default: 'a' }] },
  ]) {
    const m = fixture();
    Object.assign(m.contributes.tutorialTemplates![0], change);
    assert.throws(() => validateManifest(m));
  }
  assert.throws(
    () =>
      validateCall('kap_settings_update', {
        projectId: 'x',
        changes: { tutorial: { templateId: '../test' } },
      }),
    { code: 'INVALID_ARGUMENT' },
  );
  assert.throws(() => validateCall('kap_preview_tutorial', { projectId: 'x', page: 0 }), {
    code: 'INVALID_ARGUMENT',
  });
});
test('a paper is scoped to its template, saved by ID and validated even after a template update', async () => {
  const reg = registered();
  const templateId = 'test.one:book';
  assert.equal(reg.resolveTutorial({ templateId }).paper.id, 'square');
  const selected = { templateId, paperId: 'long' };
  assert.equal(reg.resolveTutorial(selected).paper.widthMm, 300.25);
  assert.throws(() => reg.resolveTutorial({ templateId: 'test.one:second', paperId: 'long' }), {
    code: 'TUTORIAL_PAPER_UNAVAILABLE',
  });
  for (const props of [
    { paper: { widthMm: 20, heightMm: 50 } },
    { widthMm: 80 },
    { orientation: 'landscape' },
    { paperId: 1 },
  ]) {
    assert.throws(
      () => validateCall('kap_preview_tutorial', { projectId: 'p', tutorial: { templateId, ...props } }),
      { code: 'INVALID_ARGUMENT' },
    );
  }
  const engine = new EditorEngine();
  engine.validateTutorial = (t) => reg.resolveTutorial(t).paper.id;
  const project = createValidationDemo();
  const projectId = project.id;
  await engine.execute('kap_project_import_data', { project });
  const set = (tutorial: object) =>
    engine.execute('kap_settings_update', { projectId, changes: { tutorial } });
  await set({ templateId: 'builtin', paperId: 'a4-wide' });
  assert.equal(engine.getProject().settings.tutorial?.paperId, 'a4-wide');
  await set({ templateId });
  assert.deepEqual(engine.getProject().settings.tutorial, { templateId, paperId: 'square' });
  await set(selected);
  const file = await zipProject(engine.getProject());
  const definition = reg.installed.get('test.one')!.manifest.contributes.tutorialTemplates![0];
  definition.papers!.pop();
  const saved = await decodeProject(file, 'test.kaproj');
  assert.deepEqual(saved.settings.tutorial, selected);
  assert.throws(() => reg.resolveTutorial(saved.settings.tutorial), { code: 'TUTORIAL_PAPER_UNAVAILABLE' });
  await assert.rejects(set(selected), { code: 'TUTORIAL_PAPER_UNAVAILABLE' });
  await set({ templateId: 'builtin' });
  assert.equal(engine.getProject().settings.tutorial, undefined);
});
test('project setting is atomic, supports old projects and keeps only current layouts valid', async () => {
  const engine = new EditorEngine();
  const reg = registered();
  engine.validateTutorial = (t) => {
    reg.resolveTutorial(t);
  };
  const demo = createValidationDemo();
  const projectId = demo.id;
  await engine.execute('kap_project_import_data', { project: demo });
  assert.equal(sceneQuery(engine, { projectId }).settings.tutorial.templateId, 'builtin');
  const tutorial = { templateId: 'test.two:book', parameters: { ink: '#ab5567' } };
  const input = { projectId, expectedRevision: demo.revision, changes: { tutorial } };
  await engine.execute('kap_settings_update', input);
  const saved = engine.getProject();
  assert.deepEqual(saved.settings.tutorial, tutorial);
  assert.equal(saved.layout!.sourceRevision, saved.revision);
  assert.deepEqual(saved.layout!.placements, demo.layout!.placements);
  await assert.rejects(engine.execute('kap_settings_update', input), { code: 'REVISION_CONFLICT' });
  await assert.rejects(
    engine.execute('kap_batch', {
      projectId,
      commands: [
        { name: 'kap_part_create', args: {} },
        { name: 'kap_settings_update', args: { changes: { tutorial: { templateId: 'test.none:book' } } } },
      ],
    }),
  );
  assert.deepEqual(engine.getProject(), saved);
  const zip = await zipProject(saved);
  reg.installed.clear();
  const reloaded = await decodeProject(zip, 'book.kaproj');
  assert.deepEqual(reloaded.settings.tutorial, tutorial);
  await engine.execute('kap_history_undo', { projectId });
  assert.equal(engine.getProject().settings.tutorial, undefined);
  assert.equal(engine.getProject().layout?.sourceRevision, engine.getProject().revision);
  await engine.execute('kap_history_redo', { projectId });
  assert.deepEqual(engine.getProject().settings.tutorial, tutorial);
  await engine.execute('kap_part_update', { projectId, partId: demo.parts[0].id, changes: { name: '改名' } });
  await engine.execute('kap_settings_update', {
    projectId,
    changes: { tutorial: { templateId: 'builtin' } },
  });
  const stale = engine.getProject();
  assert.notEqual(stale.layout?.sourceRevision, stale.revision);
  assert.equal(stale.settings.tutorial, undefined);
});
