import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import type { Project } from '../core/types';
import { RenderAssembly } from '../render/scene';
import { SnapshotRenderer, type SnapshotOptions } from '../render/snapshot';
import { toBlob } from './print-canvas';
export {
  createPrintCanvas,
  exportFlatPart,
  renderClippedTexture,
  type FlatPartOptions,
} from './print-canvas';
export { generateTutorial, type TutorialOptions } from './tutorial';
export async function exportGLB(project: Project): Promise<Blob> {
  const assembly = new RenderAssembly(project, false);
  try {
    await assembly.ready;
    if (assembly.errors.length) {
      throw new Error(assembly.errors.join('；'));
    }
    assembly.root.scale.setScalar(0.001);
    assembly.root.userData = { projectId: project.id, sourceUnits: 'mm', exportUnits: 'm' };
    const result = await new GLTFExporter().parseAsync(assembly.root, {
      binary: true,
      onlyVisible: true,
      maxTextureSize: 2048,
      trs: true,
    });
    if (!(result instanceof ArrayBuffer)) {
      throw new Error('GLB 编码未返回二进制');
    }
    return new Blob([result], { type: 'model/gltf-binary' });
  } finally {
    assembly.dispose();
  }
}
export async function exportPNG(project: Project, options: SnapshotOptions = {}): Promise<Blob> {
  const renderer = new SnapshotRenderer(project);
  let canvas: HTMLCanvasElement | undefined;
  try {
    canvas = await renderer.render(options);
    return await toBlob(canvas);
  } finally {
    if (canvas) {
      canvas.width = canvas.height = 1;
    }
    renderer.dispose();
  }
}
