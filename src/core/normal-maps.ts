import type { Material, NormalMapSettings, Part } from './types';
import { materialFaceIsBack, type TextureSide } from './material-layers';
import { getMaterialPreset } from '../materials/presets';

export const DEFAULT_NORMAL_MAP: Readonly<NormalMapSettings> = Object.freeze({
  source: 'auto',
  assetId: null,
  strength: 1,
  convention: 'opengl',
  heightMm: 1,
  printEnabled: false,
  printStrength: 0.5,
  lightAzimuth: -45,
  lightElevation: 60,
});
/** Read one underlying artwork face. Back settings deliberately never inherit the front. */
export function readNormalMap(
  material: Pick<Material, 'normalMap' | 'backNormalMap'>,
  back = false,
): NormalMapSettings {
  return { ...DEFAULT_NORMAL_MAP, ...material[back ? 'backNormalMap' : 'normalMap'] };
}
/** Public sides refer to physical faces, matching artwork and layer commands. */
export function normalMapKey(
  part: Pick<Part, 'flipPrint'>,
  side: TextureSide = 'front',
): 'normalMap' | 'backNormalMap' {
  return materialFaceIsBack(part, side) ? 'backNormalMap' : 'normalMap';
}
/** Configuration availability only; image decoding and visual relief remain renderer concerns. */
export function normalMapAvailable(material: Material, back = false): boolean {
  const settings = readNormalMap(material, back);
  if (settings.source === 'off') {
    return false;
  }
  if (settings.source === 'normal') {
    return settings.assetId !== null;
  }
  if (settings.source === 'height') {
    return true;
  }
  if (back ? material.backTextureAssetId : material.textureAssetId) {
    return false;
  }
  return Boolean(getMaterialPreset(back ? material.backPresetId : material.presetId)?.scan?.normal);
}
