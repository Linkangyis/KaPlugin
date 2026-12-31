import { DEFAULT_TUTORIAL, type TutorialSettings, type TutorialValue } from '../core/tutorial-settings';
import { registry } from '../extensions/registry';
import { button, element as el, icon } from '../ui/controls';
import { BookOpen, Eye, Blocks, RotateCcw } from 'lucide';
import './tutorial-settings.css';

type Params = Record<string, TutorialValue>;
type Options = {
  projectId: string;
  value: TutorialSettings;
  change: (value: TutorialSettings) => void;
  preview: (value: TutorialSettings) => Promise<unknown>;
  extensions: () => Promise<unknown>;
};

/** Same project-scoped draft in the inspector and in Settings. No runtime-created menu or hardcoded template ID. */
export function tutorialSettings(root: HTMLElement, opts: Options) {
  let current = structuredClone(opts.value);
  const drafts = new Map<string, Params>();
  const selector = el('select', 'settings-input');
  selector.name = 'tutorialTemplate';
  selector.setAttribute('aria-label', '说明书模板');
  const info = el('div', 'guide-template-info');
  const description = el('div', 'guide-template-description');
  const inputs = el('div', 'guide-params');
  const issue = el('div', 'guide-issue');
  issue.setAttribute('role', 'status');
  const buttons = el('div', 'guide-buttons');
  const label = el('label', 'guide-label');
  label.append(el('span', '', '说明书模板'), selector);
  const preview = button(
    '预览说明书',
    async () => {
      preview.disabled = true;
      try {
        const value = read();
        await opts.preview(value);
      } catch (e) {
        issue.textContent = e instanceof Error ? e.message : String(e);
      } finally {
        try {
          read();
          preview.disabled = false;
        } catch {
          preview.disabled = true;
        }
      }
    },
    Eye,
  );
  const open = button(
    '扩展中心',
    () =>
      void opts.extensions().catch((e) => {
        issue.textContent = String(e.message || e);
      }),
    Blocks,
  );
  const reset = button(
    '恢复默认',
    () => {
      drafts.clear();
      current = { templateId: DEFAULT_TUTORIAL };
      changed();
      render();
    },
    RotateCcw,
  );
  reset.title = '恢复内置模板，应用后生效';
  const resetValues = button(
    '重置参数',
    () => {
      drafts.delete(current.templateId);
      current = { templateId: current.templateId };
      changed();
      render();
    },
    RotateCcw,
  );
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
          current = { templateId: settings.templateId, parameters };
          changed();
          render();
        },
      });
    } catch (e) {
      issue.textContent = e instanceof Error ? e.message : String(e);
    }
  });
  const header = el('div', 'guide-heading');
  header.append(icon(BookOpen, 15), el('strong', '', '装配说明书'), el('small'));
  buttons.append(preview, custom, open, resetValues, reset);
  root.classList.add('guide-template');
  root.replaceChildren(header, label, info, description, inputs, issue, buttons);
  function read() {
    const resolved = registry.resolveTutorial(current);
    return {
      templateId: resolved.info.id,
      ...(resolved.info.parameters.length ? { parameters: resolved.parameters } : {}),
    };
  }
  function changed() {
    opts.change(structuredClone(current));
  }
  selector.onchange = () => {
    drafts.set(current.templateId, { ...current.parameters });
    const id = selector.value;
    current = { templateId: id, ...(drafts.has(id) ? { parameters: drafts.get(id) } : {}) };
    changed();
    render();
  };
  function render() {
    const templates = registry.tutorialTemplates();
    const active = templates.find((t) => t.id === current.templateId);
    selector.replaceChildren();
    for (const info of templates) {
      const option = el(
        'option',
        '',
        info.title + (info.provider === 'builtin' ? '' : ' · ' + info.provider),
      );
      option.value = info.id;
      selector.append(option);
    }
    if (!active) {
      const missing = el('option', '', '不可用 · ' + current.templateId);
      missing.value = current.templateId;
      missing.disabled = true;
      selector.append(missing);
    }
    selector.value = current.templateId;
    header.querySelector('small')!.textContent = active
      ? active.paper + ' ' + (active.orientation === 'portrait' ? '竖版' : '横版')
      : '不可用';
    info.textContent = active
      ? active.provider === 'builtin'
        ? '编辑器内置'
        : active.provider + ' · v' + active.version
      : current.templateId;
    description.textContent =
      active?.description ||
      (!active ? '原选择已保留。重新启用对应扩展，或切换默认模板。' : '由扩展提供版式。');
    reset.disabled = current.templateId === DEFAULT_TUTORIAL;
    inputs.replaceChildren();
    resetValues.hidden =
      !active || (!active.parameters.length && !Object.keys(current.parameters ?? {}).length);
    custom.hidden = true;
    if (active && registry.ui?.templateSettings && active.kind === 'renderer') {
      const choice = registry.resolveTutorial({ templateId: active.id });
      custom.hidden = !choice.entry?.item.settingsView;
    }
    const validate = () => {
      try {
        read();
        issue.textContent = '';
        preview.disabled = false;
      } catch (e) {
        issue.textContent = e instanceof Error ? e.message : String(e);
        preview.disabled = true;
      }
    };
    for (const field of active?.parameters ?? []) {
      const row = el('label', 'guide-label');
      row.append(el('span', '', field.title));
      const input = field.type === 'select' ? el('select', 'settings-input') : el('input', 'settings-input');
      const value = current.parameters?.[field.id] ?? field.default;
      input.name = 'tutorial.' + field.id;
      if (input instanceof HTMLSelectElement) {
        for (const entry of field.choices ?? []) {
          const option = el('option', '', entry.title);
          option.value = entry.value;
          input.append(option);
        }
      } else {
        input.type = field.type === 'boolean' ? 'checkbox' : field.type;
        if (field.type === 'number') {
          input.step = 'any';
          if (field.min !== undefined) {
            input.min = String(field.min);
          }
          if (field.max !== undefined) {
            input.max = String(field.max);
          }
        }
        if (field.type === 'boolean') {
          input.checked = Boolean(value);
          row.classList.add('guide-boolean');
        }
      }
      if (field.type !== 'boolean') {
        input.value = String(value);
      }
      input.oninput = input.onchange = () => {
        const next =
          field.type === 'boolean'
            ? (input as HTMLInputElement).checked
            : field.type === 'number'
              ? (input as HTMLInputElement).valueAsNumber
              : input.value;
        current.parameters = { ...current.parameters, [field.id]: next };
        changed();
        validate();
      };
      row.append(input);
      if (field.description) {
        row.append(el('small', '', field.description));
      }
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
