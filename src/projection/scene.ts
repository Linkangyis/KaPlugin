import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createPartGeometry, partQuaternion, pointInRing } from '../core/geometry';
import type { Part, Vec2, Vec3 } from '../core/types';
import { dist, nearest, type TabEdge } from './features';
import type { Plan, Ring, Pose } from './types';

export function projectionScene(
  host: HTMLElement,
  place: (point: Vec2, face: 'front' | 'back') => void,
  pickEdge: (id: string) => void,
) {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(36, 1, 0.01, 10000);
  const canvas = host.ownerDocument.createElement('canvas');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  host.append(canvas);
  camera.up.set(0, 0, 1);
  const orbit = new OrbitControls(camera, canvas);
  const source = new T.Group();
  const model = new T.Group();
  const guides = new T.Group();
  const key = new T.DirectionalLight(0xfff5dc, 2.25);
  key.position.set(35, -65, 100);
  scene.add(key, new T.HemisphereLight(0xfffcf4, 0x637189, 1.6), model, source, guides);
  let current = '';
  let relative: Pose | undefined;
  let preview: Plan | undefined;
  const offset = new T.Vector3();
  let scale = 80;
  let displaced = 0;
  let alpha = 0.48;
  let live = true;
  // The badges follow the material (also during a trial stroke), not the world axes.
  const labels = host.ownerDocument.createElement('div');
  labels.className = 'pj-edge-labels';
  host.append(labels);
  let pins: { button: HTMLButtonElement; leader: HTMLElement; point: T.Vector3 }[] = [];
  const screen = (pt: T.Vector3, w: number, h: number) => {
    const p = pt.applyMatrix4(source.matrixWorld).project(camera);
    return [((p.x + 1) * w) / 2, ((1 - p.y) * h) / 2, p.z];
  };
  let projected: { id: string; ring: Vec2[] }[] | undefined;
  function render() {
    if (!live) {
      return;
    }
    renderer.render(scene, camera);
    if (!pins.length) {
      return;
    }
    const w = host.clientWidth;
    const h = host.clientHeight;
    projected = undefined;
    const center = screen(sourceCenter.clone(), w, h);
    const reserved: { x: number; y: number }[] = [];
    for (const { button, leader, point } of pins) {
      const [x, y, z] = screen(point.clone(), w, h);
      if (z > 1 || z < -1 || x < 0 || x > w || y < 0 || y > h) {
        button.hidden = leader.hidden = true;
        continue;
      }
      const side = x >= center[0] ? 1 : -1;
      const bx = Math.max(41, Math.min(w - 41, x + side * 72));
      let by = Math.max(15, Math.min(h - 42, y));
      const free = (v: number) => reserved.every((p) => Math.abs(p.x - bx) > 80 || Math.abs(p.y - v) > 25);
      if (!free(by)) {
        const candidates = Array.from({ length: Math.ceil(h / 26) }, (_, i) => 15 + i * 26).filter(
          (v) => v < h - 39 && free(v),
        );
        if (!candidates.length) {
          button.hidden = leader.hidden = true;
          continue;
        }
        by = candidates.sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0];
      }
      reserved.push({ x: bx, y: by });
      button.hidden = leader.hidden = false;
      button.style.transform = 'translate(' + bx + 'px,' + by + 'px) translate(-50%,-50%)';
      leader.style.width = Math.hypot(bx - x, by - y) + 'px';
      leader.style.transform =
        'translate(' + x + 'px,' + y + 'px) rotate(' + Math.atan2(by - y, bx - x) + 'rad)';
    }
  }
  const sourceCenter = new T.Vector3();
  let down: Vec2 | undefined;
  let tabClick = false;
  function hitTab(e: MouseEvent) {
    if (!preview || !pins.length) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const cursor: Vec2 = [e.clientX - rect.left, e.clientY - rect.top];
    let best = 7;
    let id: string | undefined;
    projected ??= preview.features.flatMap((f) => {
      const pts = f.outline.map((p) => screen(new T.Vector3(...p, 0), rect.width, rect.height));
      if (pts.some((p) => Math.abs(p[2]) > 1)) {
        return [];
      }
      return [{ id: f.id, ring: pts.map(([x, y]): Vec2 => [x, y]) }];
    });
    for (const f of projected) {
      const { ring } = f;
      if (pointInRing(cursor, ring) >= 0) {
        return f.id;
      }
      for (const [i, p] of ring.entries()) {
        const q = ring[(i + 1) % ring.length];
        const distance = dist(cursor, nearest(cursor, p, q));
        if (distance < best) {
          best = distance;
          id = f.id;
        }
      }
    }
    return id;
  }
  canvas.onpointerdown = (e) => {
    down = e.button === 0 && e.isPrimary ? [e.clientX, e.clientY] : undefined;
    tabClick = false;
  };
  canvas.onpointermove = (e) => {
    if (down && dist(down, [e.clientX, e.clientY]) > 4) {
      down = undefined;
    }
    if (!e.buttons) {
      canvas.style.cursor = hitTab(e) ? 'pointer' : '';
    }
  };
  canvas.onpointercancel = () => {
    down = undefined;
  };
  canvas.onpointerup = (e) => {
    if (!down || e.button !== 0) {
      return;
    }
    const click = dist(down, [e.clientX, e.clientY]) <= 4;
    down = undefined;
    const id = click && hitTab(e);
    if (id) {
      tabClick = true;
      pickEdge(id);
    }
  };
  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) {
      return;
    }
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    render();
  };
  const observer = new ResizeObserver(() => {
    resize();
    if (current.startsWith('single:')) {
      view('front');
    }
  });
  observer.observe(host);
  orbit.addEventListener('change', render);
  const clean = (group: T.Group) => {
    group.traverse((item) => {
      if (item instanceof T.Mesh || item instanceof T.Line) {
        item.geometry.dispose();
        item.material.dispose();
      }
    });
    group.clear();
  };
  function view(mode = 'fit') {
    const side = current.endsWith(':back') ? -1 : 1;
    const axis = preview?.slots[0]?.insertion;
    // Keep a clear view of the two faces even when the tab row is rotated in plane.
    const n = axis ? Math.hypot(axis[0], axis[1]) : 0;
    const u = n > 1e-5 ? axis![0] / n : 0;
    const v = n > 1e-5 ? axis![1] / n : 1;
    const dir =
      mode === 'front'
        ? [0, -0.00001, side]
        : mode === 'side'
          ? [v, -u, 0.001]
          : [0.76 * v + 1.45 * u, -0.76 * u + 1.45 * v, 1.08 * side];
    const box = new T.Box3().setFromObject(model);
    if (source.visible) {
      box.expandByObject(source);
    }
    const aim = box.getCenter(new T.Vector3());
    scale = Math.max(10, box.getSize(new T.Vector3()).length());
    orbit.target.copy(aim);
    const forward = new T.Vector3(...dir).normalize();
    const right = new T.Vector3().crossVectors(camera.up, forward).normalize();
    const up = new T.Vector3().crossVectors(forward, right);
    const half = box.getSize(new T.Vector3()).multiplyScalar(0.5);
    const tan = Math.tan(T.MathUtils.degToRad(camera.fov / 2));
    let distance = 0;
    for (const x of [-1, 1]) {
      for (const y of [-1, 1]) {
        for (const z of [-1, 1]) {
          const corner = new T.Vector3(x * half.x, y * half.y, z * half.z);
          const radius = Math.max(
            Math.abs(corner.dot(right)) / Math.max(camera.aspect, 0.1),
            Math.abs(corner.dot(up)),
          );
          distance = Math.max(distance, corner.dot(forward) + (1.12 * radius) / tan);
        }
      }
    }
    camera.position.copy(aim).addScaledVector(forward, distance);
    camera.near = Math.max(0.001, scale / 1e5);
    camera.far = scale * 100;
    camera.updateProjectionMatrix();
    orbit.update();
    render();
  }
  const mesh = (part: Part, parent: T.Group, color: number, transparent: boolean) => {
    const geom = createPartGeometry(part);
    const mat = new T.MeshStandardMaterial({
      color,
      roughness: 0.78,
      side: T.DoubleSide,
      transparent,
      opacity: transparent ? alpha : 1,
      depthWrite: !transparent,
    });
    const obj = new T.Mesh(geom, mat);
    const edge = new T.LineSegments(
      new T.EdgesGeometry(geom, 25),
      new T.LineBasicMaterial({
        color: transparent ? 0x98b5cc : 0x885c38,
        transparent,
        opacity: transparent ? 0.65 : 1,
      }),
    );
    parent.add(obj, edge);
    return obj;
  };
  const loop = (ring: Ring, z: number, color: number, parent: T.Group) => {
    const geometry = new T.BufferGeometry().setFromPoints(ring.map((v) => new T.Vector3(...v, z)));
    const line = new T.LineLoop(
      geometry,
      new T.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.97 }),
    );
    line.renderOrder = 5;
    parent.add(line);
  };
  let hostMesh: T.Mesh | undefined;
  canvas.ondblclick = (e) => {
    if (!hostMesh || tabClick) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) * 2) / rect.width - 1,
        1 - ((e.clientY - rect.top) * 2) / rect.height,
      ),
      camera,
    );
    const hit = ray.intersectObject(hostMesh, false)[0];
    if (hit?.face && Math.abs(hit.face.normal.z) > 0.99) {
      place([hit.point.x, hit.point.y], hit.face.normal.z > 0 ? 'front' : 'back');
    }
  };
  function slide(fraction: number) {
    displaced = fraction;
    if (relative) {
      source.position.fromArray(relative.position).addScaledVector(offset, fraction);
    }
    render();
  }
  function refresh(
    a: Part,
    b: Part,
    plan?: Plan,
    marks: { points: Vec3[]; color?: string }[] = [],
    edges: TabEdge[] = [],
  ) {
    clean(source);
    clean(model);
    clean(guides);
    preview = plan;
    labels.replaceChildren();
    pins = [];
    for (const mark of marks) {
      const color = /^#[a-fA-F0-9]{6}$/.test(mark.color ?? '') ? mark.color : '#8de9ff';
      const line = new T.Line(
        new T.BufferGeometry().setFromPoints(mark.points.map((p) => new T.Vector3(...p))),
        new T.LineBasicMaterial({ color, transparent: true, depthTest: false }),
      );
      line.renderOrder = 6;
      guides.add(line);
    }
    relative = plan?.relative;
    hostMesh = mesh(plan?.cuttable ? { ...b, ...plan.after } : b, model, 0x80a4c5, true);
    mesh(a, source, 0xdeab77, false);
    source.visible = !!relative;
    if (relative && plan) {
      source.quaternion.copy(partQuaternion(relative));
      offset.fromArray(plan.offset).applyQuaternion(partQuaternion(b).invert());
      const selected = new Set(plan.selectedTabIds);
      for (const f of plan.features) {
        const active = selected.has(f.id);
        if (active || edges.length > 1) {
          for (const z of [-1, 1]) {
            loop(f.outline, (z * a.thickness) / 2, active ? 0x5fe4ff : 0xf6bd72, source);
          }
        }
      }
      if (edges.length > 1) {
        const board = new T.Box3().setFromPoints(a.outline.map((v) => new T.Vector3(...v, 0)));
        board.getCenter(sourceCenter);
        for (const edge of edges) {
          const f = plan.features.find((f) => f.id === edge.tabIds[0])!;
          const button = host.ownerDocument.createElement('button');
          const leader = host.ownerDocument.createElement('i');
          button.dataset.pickEdge = f.id;
          button.classList.toggle(
            'active',
            edge.tabIds.some((id) => selected.has(id)),
          );
          button.textContent = edge.label;
          button.title = '使用 A 板' + edge.label + '的 ' + edge.tabIds.length + ' 枚插舌';
          const point = new T.Vector3(...f.center, 0).addScaledVector(
            new T.Vector3(...f.direction, 0),
            f.depth / 2,
          );
          pins.push({ button, leader, point });
          labels.append(leader, button);
        }
      }
      for (const s of plan.slots) {
        for (const cut of s.cuts) {
          for (const z of [-1, 1]) {
            loop(cut, (z * b.thickness) / 2, plan.cuttable ? 0x64eeaf : 0xff7767, model);
          }
        }
        for (const r of s.entry) {
          loop(r, ((s.face === 'front' ? 1 : -1) * b.thickness) / 2, 0x63d5ff, model);
        }
        for (const r of s.exit) {
          loop(r, ((s.face === 'front' ? -1 : 1) * b.thickness) / 2, 0xc792ff, model);
        }
      }
      source.position.fromArray(relative.position);
    }
    const insertion = plan?.slots[0]?.insertion;
    const edge = edges.find((e) => e.tabIds.some((id) => plan?.selectedTabIds.includes(id)));
    const id =
      a.id +
      ':' +
      b.id +
      ':' +
      (edge?.tabIds[0] ?? '') +
      ':' +
      (insertion
        ?.slice(0, 2)
        .map((x) => x.toFixed(3))
        .join(',') ?? '') +
      ':' +
      (plan?.slots[0]?.face ?? '');
    if (id !== current) {
      current = id;
      resize();
      view();
    }
    slide(displaced);
  }
  function single(part: Part, outlines: Ring[]) {
    clean(source);
    clean(model);
    clean(guides);
    preview = undefined;
    relative = undefined;
    labels.replaceChildren();
    pins = [];
    projected = undefined;
    source.visible = false;
    hostMesh = undefined;
    mesh(part, model, 0xdeab77, false);
    for (const ring of outlines) {
      for (const sign of [-1, 1]) {
        loop(ring, (sign * part.thickness) / 2, 0x5fe4ff, model);
      }
    }
    const id = 'single:' + part.id + ':' + (outlines.length ? 'tab' : 'slot');
    if (id !== current) {
      current = id;
      resize();
      view('front');
    } else {
      render();
    }
  }
  function opacity(value: number) {
    alpha = value;
    if (hostMesh) {
      (hostMesh.material as T.Material).opacity = alpha;
    }
    render();
  }
  return {
    view,
    slide,
    opacity,
    refresh,
    single,
    dispose() {
      live = false;
      labels.remove();
      pins = [];
      observer.disconnect();
      orbit.removeEventListener('change', render);
      orbit.dispose();
      clean(source);
      clean(model);
      clean(guides);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
