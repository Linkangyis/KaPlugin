import { createElement } from 'lucide';
export type IconShape = Parameters<typeof createElement>[0];

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
  owner: Document = document,
) {
  const node = owner.createElement(tag);
  if (className) {
    node.className = className;
  }
  node.textContent = text;
  return node;
}

export function icon(shape: IconShape, size?: number) {
  const node = createElement(shape);
  if (size !== undefined) {
    node.setAttribute('width', String(size));
    node.setAttribute('height', String(size));
  } else {
    node.setAttribute('aria-hidden', 'true');
  }
  return node;
}

export function button(
  label: string,
  click: (event: MouseEvent) => void,
  shape?: IconShape,
  className = '',
  size?: number,
) {
  const node = element('button', className, label);
  node.type = 'button';
  if (shape) {
    node.prepend(icon(shape, size));
  }
  node.onclick = click;
  return node;
}

export function iconButton(label: string, click: () => void, shape: IconShape, className = 'setting-icon') {
  const node = button('', click, shape, className);
  node.title = label;
  node.setAttribute('aria-label', label);
  return node;
}
