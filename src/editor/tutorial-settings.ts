import { DEFAULT_TUTORIAL, isDefaultTutorial, type TutorialSettings } from '../core/tutorial-settings';
import { registry } from '../extensions/registry';
import { button, element as el } from '../ui/controls';
import './tutorial-settings.css';

type Options = {
  projectId: string;
  value: TutorialSettings;
  change: (value: TutorialSettings) => void;
  preview: (value: TutorialSettings) => Promise<unknown>;
  extensions: () => Promise<unknown>;
};
function field(label: string, input: HTMLInputElement | HTMLSelectElement) {
  const row = el('label', 'field');
  row.append(el('span', '', label), input);
  return row;
}
function option(value: string, label: string, description = '') {
  const entry = el('option', '', label);
  entry.value = value;
  entry.title = description;
  return entry;
}
/** One project draft shared by the inspector and the settings window. */
export function tutorialSettings(root: HTMLElement, opts: Options) {
  let current = structuredClone(opts.value);
  const drafts = new Map<string, TutorialSettings>();
  let previewing = false;
  const selector = el('select');
  selector.name = 'tutorialTemplate';
  const paper = el('select');
  paper.name = 'tutorialPaper';
  const grid = el('div', 'form-grid');
  const fixed = el('input');
  fixed.readOnly = true;
  fixed.type = 'text';
  fixed.setAttribute('aria-label', '固定纸张规格 mm');
  const paperField = field('纸张规格 mm', paper);
  const fixedField = field('纸张规格 mm', fixed);
  grid.append(field('说明书模板', selector), paperField, fixedField);
  const inputs = el('div', 'form-grid guide-params');
  const issue = el('div', 'guide-issue');
  issue.setAttribute('role', 'status');
  const report = (e: unknown) => {
    issue.textContent = e instanceof Error ? e.message : String(e);
  };
  const buttons = el('div', 'form-actions guide-buttons');
  const preview = button('预览说明书', async () => {
    previewing = preview.disabled = true;
    issue.textContent = '';
    try {
      await opts.preview(read());
    } catch (e) {
      report(e);
    } finally {
      previewing = false;
      validate(false);
    }
  });
  const open = button('扩展中心', () => void opts.extensions().catch(report));
  const reset = button('恢复默认', () => {
    drafts.clear();
    current = { templateId: DEFAULT_TUTORIAL };
    render();
    changed();
  });
  reset.title = '恢复内置模板和默认纸张，应用后生效';
  const resetValues = button('重置参数', () => {
    drafts.delete(current.templateId);
    delete current.parameters;
    render();
    changed();
  });
  const custom = button('更多参数…', async () => {
    try {
      const settings = read();
      const { entry } = registry.resolveTutorial(settings);
      if (!entry?.item.settingsView || !registry.ui?.templateSettings) {
        return;
      }
      const snapshot = JSON.stringify(current);
      await registry.ui.templateSettings(entry.ext, entry.item.settingsView, {
        settings,
        projectId: opts.projectId,
        valid: () =>
          root.isConnected &&
          registry.engine?.activeProjectId === opts.projectId &&
          JSON.stringify(current) === snapshot,
        apply: (parameters) => {
          current = { ...settings, parameters };
          render();
          changed();
        },
      });
    } catch (e) {
      report(e);
    }
  });
  const resets = el('div', 'guide-resets');
  resets.append(resetValues, reset);
  buttons.append(preview, custom, open, resets);
  root.classList.add('guide-template');
  root.replaceChildren(grid, inputs, issue, buttons);
  if (!root.closest('.application-settings')) {
    root.prepend(el('h3', '', '装配说明书'));
  }

  function read() {
    return registry.resolveTutorial(current).settings;
  }
  function validate(clear = true) {
    reset.hidden = isDefaultTutorial(current);
    resets.hidden = reset.hidden && resetValues.hidden;
    try {
      read();
      if (clear) {
        issue.textContent = '';
      }
      preview.disabled = previewing;
      custom.disabled = false;
    } catch (e) {
      report(e);
      preview.disabled = custom.disabled = true;
    }
  }
  function changed() {
    validate();
    opts.change(structuredClone(current));
  }
  selector.onchange = () => {
    drafts.set(current.templateId, structuredClone(current));
    current = drafts.get(selector.value) ?? { templateId: selector.value };
    render();
    changed();
  };
  paper.onchange = () => {
    current.paperId = paper.value;
    paper.title = paper.selectedOptions[0].title;
    changed();
  };
  function render() {
    const templates = registry.tutorialTemplates();
    const active = templates.find((t) => t.id === current.templateId);
    selector.replaceChildren();
    for (const info of templates) {
      const provider = info.provider === 'builtin' ? '内置' : info.provider + ' · v' + info.version;
      const label = templates.some((t) => t.id !== info.id && t.title === info.title)
        ? info.title + ' · ' + info.provider
        : info.title;
      selector.append(option(info.id, label, [provider, info.description].filter(Boolean).join('\n')));
    }
    if (!active) {
      const missing = option(current.templateId, '不可用 · ' + current.templateId);
      missing.disabled = true;
      selector.append(missing);
    }
    selector.value = current.templateId;
    selector.title = selector.selectedOptions[0]?.title ?? '';
    paper.replaceChildren();
    const papers = active?.papers ?? [];
    for (const p of papers) {
      const name = p.title + ' · ' + p.widthMm + ' × ' + p.heightMm;
      paper.append(option(p.id, name, name + ' mm'));
    }
    const selected = current.paperId ?? papers[0]?.id;
    const missing = !papers.some((p) => p.id === selected);
    if (missing) {
      const entry = option(selected ?? '', selected ? '不可用 · ' + selected : '暂无可用纸张');
      entry.disabled = true;
      paper.prepend(entry);
    }
    paper.value = selected ?? '';
    paper.title = paper.selectedOptions[0]?.title ?? '';
    paperField.hidden = !missing && papers.length === 1;
    paper.disabled = !papers.length || paperField.hidden;
    fixedField.hidden = !paperField.hidden;
    fixed.value = paper.selectedOptions[0]?.textContent ?? '';
    fixed.title = paper.title;
    inputs.replaceChildren();
    resetValues.hidden =
      !active || (!active.parameters.length && !Object.keys(current.parameters ?? {}).length);
    custom.hidden = true;
    if (active && registry.ui?.templateSettings && active.kind === 'renderer') {
      custom.hidden = !registry.resolveTutorial({ templateId: active.id }).entry?.item.settingsView;
    }
    for (const param of active?.parameters ?? []) {
      const input = param.type === 'select' ? el('select') : el('input');
      const row = field(param.title, input);
      const value = current.parameters?.[param.id] ?? param.default;
      input.name = 'tutorial.' + param.id;
      if (input instanceof HTMLSelectElement) {
        for (const entry of param.choices ?? []) {
          input.append(option(entry.value, entry.title));
        }
      } else {
        input.type = param.type === 'boolean' ? 'checkbox' : param.type;
        if (param.type === 'number') {
          input.step = 'any';
          if (param.min !== undefined) {
            input.min = String(param.min);
          }
          if (param.max !== undefined) {
            input.max = String(param.max);
          }
        }
        if (param.type === 'boolean') {
          input.checked = Boolean(value);
          row.classList.add('guide-boolean');
        }
      }
      if (param.type !== 'boolean') {
        input.value = String(value);
      }
      if (param.description) {
        row.title = param.description;
        input.setAttribute('aria-description', param.description);
        if (param.type === 'text') {
          (input as HTMLInputElement).placeholder = param.description;
        }
      }
      input.oninput = input.onchange = () => {
        const next =
          param.type === 'boolean'
            ? (input as HTMLInputElement).checked
            : param.type === 'number'
              ? (input as HTMLInputElement).valueAsNumber
              : input.value;
        current.parameters = { ...current.parameters, [param.id]: next };
        changed();
      };
      inputs.append(row);
    }
    validate();
  }
  render();
  return {
    read,
    refresh: render,
    get value() {
      return structuredClone(current);
    },
  };
}
