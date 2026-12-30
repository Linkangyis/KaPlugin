import {
  createIcons,
  createElement as createIcon,
  Layers2,
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  MousePointer2,
  Move,
  RotateCw,
  Maximize2,
  RectangleHorizontal,
  Hexagon,
  CircleDot,
  Puzzle,
  Grid2X2,
  Settings,
  CircleHelp,
  Play,
  Pause,
  Diamond,
  X,
  Undo2,
  Redo2,
  Save,
  Package,
  ScanLine,
} from 'lucide';
const icons = {
  MousePointer2,
  Move,
  RotateCw,
  Maximize2,
  RectangleHorizontal,
  Hexagon,
  CircleDot,
  Puzzle,
  Grid2X2,
  Settings,
  CircleHelp,
  Play,
  Pause,
  Diamond,
  X,
  Undo2,
  Redo2,
  Save,
  Package,
  ScanLine,
};
function put(selector: string, name: string) {
  document.querySelectorAll<HTMLElement>(selector).forEach((node) => {
    if (node.dataset.uiIcon === name && node.querySelector('svg')) {
      return;
    }
    node.dataset.uiIcon = name;
    node.innerHTML = `<i data-lucide="${name}" aria-hidden="true"></i>`;
  });
}
function paint() {
  createIcons({ icons, attrs: { 'stroke-width': 1.5, width: 16, height: 16 } });
  document.querySelectorAll('svg[data-lucide]').forEach((svg) => svg.removeAttribute('data-lucide'));
}
export function installEditorIcons() {
  for (const [tool, name] of Object.entries({
    select: 'mouse-pointer-2',
    translate: 'move',
    rotate: 'rotate-cw',
    scale: 'maximize-2',
  })) {
    put(`.tool-rail [data-tool="${tool}"]`, name);
  }
  for (const [action, name] of Object.entries({
    'add-rectangle': 'rectangle-horizontal',
    'draw-polygon': 'hexagon',
    'add-hole': 'circle-dot',
    projection: 'scan-line',
    pack: 'grid-2-x2',
    'global-settings': 'settings',
    help: 'circle-help',
  })) {
    put(`.tool-rail [data-action="${action}"]`, name);
  }
  put('#dialog-x,#output-close', 'x');
  paint();
}
export function updateDocumentIcons() {
  put('.document-file-icon', 'diamond');
  paint();
}

// Reuse the SVG strings when filtering or rebuilding a long parts list.
export function createPartIcons() {
  const markup = (icon: typeof Eye) => {
    const svg = createIcon(icon);
    svg.setAttribute('aria-hidden', 'true');
    return svg.outerHTML;
  };
  return {
    part: markup(Layers2),
    visible: markup(Eye),
    hidden: markup(EyeOff),
    locked: markup(Lock),
    unlocked: markup(LockOpen),
  };
}
const playbackStates = new WeakMap<HTMLElement, boolean>();
/** Assembly and mechanism playback share one icon/label presentation. A frame
 * with the same state leaves the existing SVG and label nodes untouched. */
export function updatePlaybackButton(button: HTMLElement, playing: boolean) {
  if (playbackStates.get(button) === playing) {
    return;
  }
  playbackStates.set(button, playing);
  const label = playing ? '暂停' : '播放';
  button.innerHTML = `<i data-lucide="${playing ? 'pause' : 'play'}" aria-hidden="true"></i><span>${label}</span>`;
  button.setAttribute('aria-label', label);
  button.title = label;
  paint();
}
export function updatePlayIcon(playing: boolean) {
  const button = document.getElementById('play-button');
  if (button) {
    updatePlaybackButton(button, playing);
  }
}
