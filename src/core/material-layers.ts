import { EditorError, type Material, type Part, type Project, type TextureLayer, type Vec2 } from './types';
import { newId } from './defaults';
import { getMaterialPreset } from '../materials/presets';

export type TextureSide = 'front' | 'back';
/** Public sides are physical faces; flipPrint exchanges their underlying artwork. */
export function materialFaceIsBack(part: Pick<Part, 'flipPrint'>, side: TextureSide = 'front'): boolean {
  return (side === 'back') !== Boolean(part.flipPrint);
}
export function materialLayersKey(
  part: Pick<Part, 'flipPrint'>,
  side: TextureSide = 'front',
): 'textureLayers' | 'backTextureLayers' {
  return materialFaceIsBack(part, side) ? 'backTextureLayers' : 'textureLayers';
}
export function partMaterial(project: Project, part: Part): Material {
  const material = project.materials.find((item) => item.id === part.materialId);
  if (!material) {
    throw new EditorError('INVALID_REFERENCE', '零件引用的材质不存在', { partId: part.id });
  }
  return material;
}
/** Called only on a transaction draft, so reference failures roll back the copy as well. */
export function ownPartMaterial(project: Project, part: Part): Material {
  if (part.locked) {
    throw new EditorError('LOCKED', `零件已锁定：${part.name}`, { partId: part.id });
  }
  const material = partMaterial(project, part);
  if (!project.parts.some((item) => item.id !== part.id && item.materialId === material.id)) {
    return material;
  }
  const copy = {
    ...structuredClone(material),
    id: newId('material'),
    name: `${material.name} · ${part.code || part.name}`,
  };
  project.materials.push(copy);
  part.materialId = copy.id;
  return copy;
}
export function createTextureLayer(
  properties: Partial<TextureLayer> & Pick<TextureLayer, 'assetId'>,
): TextureLayer {
  return {
    id: newId('layer'),
    name: '图片图层',
    visible: true,
    opacity: 1,
    position: [0, 0],
    size: [40, 40],
    rotation: 0,
    flipX: false,
    flipY: false,
    fit: 'contain',
    ...structuredClone(properties),
  };
}
export function cloneTextureLayer(source: TextureLayer, name?: string, offset: Vec2 = [3, -3]): TextureLayer {
  return {
    ...structuredClone(source),
    id: newId('layer'),
    name: name ?? `${source.name} 副本`,
    position: [source.position[0] + offset[0], source.position[1] + offset[1]],
  };
}
export function applyMaterialPreset(
  material: Material,
  part: Part,
  presetId: string,
  side: TextureSide | 'both' = 'both',
) {
  const preset = getMaterialPreset(presetId);
  if (!preset) {
    throw new EditorError('NOT_FOUND', `内置材质不存在：${presetId}`);
  }
  const faces: TextureSide[] = side === 'both' ? ['front', 'back'] : [side];
  for (const face of faces) {
    delete material[materialFaceIsBack(part, face) ? 'backNormalMap' : 'normalMap'];
    if (materialFaceIsBack(part, face)) {
      Object.assign(material, {
        backPresetId: preset.id,
        backColor: preset.backColor,
        backTexturePeriodMm: [...preset.tileSizeMm],
        backTextureAssetId: null,
        backTextureScale: [1, 1],
        backTextureOffset: [0, 0],
        backTextureRotation: 0,
        backTextureFilters: { brightness: 1, contrast: 1, saturation: 1 },
        backRoughness: preset.roughness,
        backMetalness: preset.metalness,
      });
    } else {
      // Legacy backs inherit the front finish. Freeze it before replacing only
      // the front, then allow both faces to be adjusted independently thereafter.
      material.backRoughness ??= material.roughness;
      material.backMetalness ??= material.metalness ?? 0;
      Object.assign(material, {
        presetId: preset.id,
        color: preset.color,
        texturePeriodMm: [...preset.tileSizeMm],
        textureAssetId: null,
        textureScale: [1, 1],
        textureOffset: [0, 0],
        textureRotation: 0,
        textureFilters: { brightness: 1, contrast: 1, saturation: 1 },
        roughness: preset.roughness,
        metalness: preset.metalness,
      });
    }
  }
  // Shared edge/type properties change only when both sides are selected.
  if (side === 'both') {
    Object.assign(material, { type: preset.type, edgeColor: preset.edgeColor });
  }
}
