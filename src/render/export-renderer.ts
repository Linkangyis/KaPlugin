import * as THREE from 'three';

export interface ExportRendererLease {
  renderer: THREE.WebGLRenderer;
  release(): void;
}
let renderer: THREE.WebGLRenderer | undefined;
let tail: Promise<void> = Promise.resolve();

/** A single offscreen context serves sequential snapshots and flat artwork.
 * Repeated AI previews and production sheets must not create/lose hundreds of
 * native GPU contexts. A released lease retains no scene or large framebuffer.
 */
export async function acquireExportRenderer(): Promise<ExportRendererLease> {
  const previous = tail;
  let unlock!: () => void;
  tail = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  await previous;
  try {
    if (renderer?.getContext().isContextLost()) {
      renderer.dispose();
      renderer = undefined;
    }
    renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    const current = renderer;
    current.setPixelRatio(1);
    current.outputColorSpace = THREE.SRGBColorSpace;
    let released = false;
    return {
      renderer: current,
      release() {
        if (released) {
          return;
        }
        released = true;
        // Render lists otherwise retain the previous scene's meshes until reuse.
        try {
          current.renderLists.dispose();
          current.setSize(1, 1, false);
          current.setClearColor(0x000000, 0);
        } finally {
          unlock();
        }
      },
    };
  } catch (error) {
    unlock();
    throw error;
  }
}
