import * as THREE from 'three';

interface SourceEntry {
  ready: Promise<THREE.Source>;
  source?: THREE.Source;
  leases: number;
  textures: Set<THREE.Texture>;
}

/** An assembly owns decoded pixels; individual faces own independent UV transforms.
 * THREE shares GPU allocations by Source, not by image URL or HTMLImageElement.
 * Pending decodes also hold a lease so deleting one face cannot retire another's source.
 */
export class TextureSourceCache {
  private entries = new Map<string, Map<string, SourceEntry>>();
  private disposed = false;

  async acquire(
    dataUrl: string,
    signature: string,
    create: () => Promise<THREE.Source>,
  ): Promise<THREE.Texture> {
    if (this.disposed) {
      throw new Error('贴图资源池已关闭');
    }
    let variants = this.entries.get(dataUrl);
    if (!variants) {
      variants = new Map();
      this.entries.set(dataUrl, variants);
    }
    let entry = variants.get(signature);
    if (!entry) {
      entry = { ready: Promise.resolve().then(create), leases: 0, textures: new Set() };
      variants.set(signature, entry);
    }
    const retained = entry;
    retained.leases++;
    const release = () => {
      if (--retained.leases !== 0) {
        return;
      }
      if (variants!.get(signature) === retained) {
        variants!.delete(signature);
      }
      if (!variants!.size && this.entries.get(dataUrl) === variants) {
        this.entries.delete(dataUrl);
      }
      const image = retained.source?.data;
      if (image instanceof HTMLCanvasElement) {
        image.width = image.height = 1;
      } else if (image instanceof HTMLImageElement) {
        image.removeAttribute('src');
      }
      if (retained.source) {
        retained.source.data = null;
      }
    };
    try {
      const source = await retained.ready;
      retained.source = source;
      if (this.disposed) {
        throw new Error('贴图资源池已关闭');
      }
      const texture = new THREE.Texture();
      texture.source = source;
      retained.textures.add(texture);
      const disposed = () => {
        texture.removeEventListener('dispose', disposed);
        retained.textures.delete(texture);
        release();
      };
      texture.addEventListener('dispose', disposed);
      return texture;
    } catch (error) {
      release();
      throw error;
    }
  }

  dispose() {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    // Pending leases settle asynchronously and release their decoded pixels then.
    for (const variants of this.entries.values()) {
      for (const entry of variants.values()) {
        for (const texture of [...entry.textures]) {
          texture.dispose();
        }
      }
    }
  }
}
