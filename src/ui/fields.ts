/** These helpers return markup for editor-owned templates. User values always pass through escapeHtml. */
const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
export function escapeHtml(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => entities[c]);
}

export function fieldLabel(label: string, control: string, className = 'field') {
  return `<label class="${className}"><span>${escapeHtml(label)}</span>${control}</label>`;
}

/** extra is for static attributes supplied by the component, e.g. min, max, step, required. */
export function field(label: string, name: string, value: unknown, type = 'number', extra = '') {
  const step = type === 'number' && !/\bstep\s*=/.test(extra) ? 'step="any"' : '';
  const input = `<input name="${escapeHtml(name)}" type="${escapeHtml(type)}" value="${escapeHtml(value)}" ${step} ${extra}>`;
  return fieldLabel(label, input);
}

export function option(id: unknown, title: unknown, selected: boolean) {
  return `<option value="${escapeHtml(id)}"${selected ? ' selected' : ''}>${escapeHtml(title)}</option>`;
}

export function entityPicker(
  id: string,
  items: ReadonlyArray<{ id: string; name: string }>,
  selected?: string,
) {
  const choices = items.map((item) => option(item.id, item.name, item.id === selected));
  return `<select id="${escapeHtml(id)}">${choices.join('')}</select>`;
}

export function actionButton(action: string, label: string, id?: string, className?: string) {
  const target = id === undefined ? '' : ` data-id="${escapeHtml(id)}"`;
  const cls = className ? ` class="${escapeHtml(className)}"` : '';
  return `<button type="button" data-action="${escapeHtml(action)}"${target}${cls}>${escapeHtml(label)}</button>`;
}

export function select(label: string, name: string, value: unknown, items: [string, string][]) {
  const choices = items.map(([id, title]) => option(id, title, id === value)).join('');
  return fieldLabel(label, `<select name="${escapeHtml(name)}">${choices}</select>`);
}

export function textarea(label: string, name: string, value: unknown) {
  const control = `<textarea name="${escapeHtml(name)}" rows="3">${escapeHtml(value)}</textarea>`;
  return fieldLabel(label, control, 'field full');
}

export function vector(label: string, prefix: string, coords: readonly [number, number, number]) {
  const axes = ['X', 'Y', 'Z'].map((axis, i) => field(axis, prefix + i, coords[i])).join('');
  return `<div class="field full"><span>${escapeHtml(label)}</span><div class="vector-fields">${axes}</div></div>`;
}

export function readForm(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form).entries());
}

export function readVector(values: Record<string, unknown>, prefix: string): [number, number, number] {
  return [Number(values[prefix + 0]), Number(values[prefix + 1]), Number(values[prefix + 2])];
}
