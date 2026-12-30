import type JSZip from 'jszip';
import { EditorError, type Project } from '../core/types';
import { getMaterialPreset, type MaterialPreset } from '../materials/presets';
import { loadPresetBlob } from '../render/preset-images';

const MAP_ROLES = ['color', 'preview', 'normal', 'roughness'] as const;
type MapRole = (typeof MAP_ROLES)[number];
export interface BundledMaterialFile {
  path: string;
  bytes: number;
  sha256: string;
}
interface BundledUse {
  partId: string;
  code: string;
  materialId: string;
  side: 'front' | 'back';
  materialSide: 'front' | 'back';
}

/** Hidden/locked parts still need printed artwork. Image assets override the preset on their own material side. */
function usedPresets(project: Project): Array<{ preset: MaterialPreset; usedBy: BundledUse[] }> {
  const materials = new Map(project.materials.map((material) => [material.id, material]));
  const used = new Map<string, { preset: MaterialPreset; usedBy: BundledUse[] }>();
  for (const part of project.parts) {
    const material = materials.get(part.materialId);
    if (!material) {
      continue;
    }
    for (const side of ['front', 'back'] as const) {
      const back = (side === 'back') !== !!part.flipPrint;
      if (back ? material.backTextureAssetId : material.textureAssetId) {
        continue;
      }
      const preset = getMaterialPreset(back ? material.backPresetId : material.presetId);
      if (!preset?.scan) {
        continue;
      }
      if (!preset.source) {
        throw new EditorError(
          'BUILTIN_MATERIAL_SOURCE_MISSING',
          `内置材质 ${preset.label} 缺少来源与许可清单`,
        );
      }
      let entry = used.get(preset.id);
      if (!entry) {
        entry = { preset, usedBy: [] };
        used.set(preset.id, entry);
      }
      entry.usedBy.push({
        partId: part.id,
        code: part.code,
        materialId: material.id,
        side,
        materialSide: back ? 'back' : 'front',
      });
    }
  }
  return [...used.values()].sort((a, b) => a.preset.id.localeCompare(b.preset.id));
}

function packagePath(path: string): string {
  if (
    !/^\/materials\/polyhaven\/[a-z0-9_]+\/[a-z0-9_.-]+\.(?:jpe?g|png|webp)$/.test(path) ||
    path.includes('..')
  ) {
    throw new EditorError('INVALID_BUNDLED_MATERIAL_PATH', '内置材质打包路径无效');
  }
  return path.slice(1);
}

/** Small, detached provenance manifest. KAPROJ records dependencies without copying the shared image library. */
export function getBundledMaterialManifest(project: Project) {
  return {
    format: 'kaplugin-builtin-materials',
    version: 1,
    projectId: project.id,
    projectRevision: project.revision,
    projectLoading:
      'Installed KaPlugin material catalog with matching preset IDs and map SHA-256 hashes is required.',
    productionSources:
      'Production ZIP includes original maps at packagePath; KAPROJ contains this dependency manifest only.',
    materials: usedPresets(project).map(({ preset, usedBy }) => ({
      presetId: preset.id,
      label: preset.label,
      source: structuredClone(preset.source!),
      tileSizeMm: [...preset.tileSizeMm],
      usedBy,
      maps: MAP_ROLES.flatMap((role) => {
        const map = preset.scan![role];
        return map ? [{ role, ...map, packagePath: packagePath(map.path) }] : [];
      }),
    })),
  };
}

/** Archive metadata only identifies dependencies; no URL or path from an imported manifest is ever fetched. */
export function validateBundledMaterialManifest(project: Project, input: unknown): void {
  const mismatch = (detail: string): never => {
    throw new EditorError(
      'BUILTIN_MATERIAL_MISMATCH',
      `内置材质依赖与当前材质库不匹配：${detail}。请安装保存该工程时使用的对应材质库版本，工程尚未打开。`,
    );
  };
  if (!input || typeof input !== 'object') {
    mismatch('依赖清单无效');
  }
  const saved = input as Record<string, unknown>;
  if (
    saved.format !== 'kaplugin-builtin-materials' ||
    saved.version !== 1 ||
    !Array.isArray(saved.materials)
  ) {
    mismatch('依赖清单格式或版本无效');
  }
  const entries = saved.materials as unknown[];
  const expected = getBundledMaterialManifest(project);
  const indexed = new Map<string, Record<string, unknown>>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      mismatch('材质条目无效');
    }
    const item = entry as Record<string, unknown>;
    const id = item.presetId;
    if (typeof id !== 'string' || indexed.has(id)) {
      mismatch('材质编号无效或重复');
    }
    const preset = getMaterialPreset(id as string);
    if (!preset?.scan) {
      mismatch(`缺少内置材质 ${String(id)}`);
    }
    indexed.set(id as string, item);
  }
  if (indexed.size !== expected.materials.length) {
    mismatch('清单与纸片实际使用的内置材质数量不同');
  }
  for (const material of expected.materials) {
    const savedMaterial = indexed.get(material.presetId);
    if (!savedMaterial || !Array.isArray(savedMaterial.maps)) {
      mismatch(`${material.label} 缺少原图清单`);
    }
    const maps = savedMaterial!.maps as unknown[];
    if (maps.length !== material.maps.length) {
      mismatch(`${material.label} 的原图数量不同`);
    }
    const roles = new Set<string>();
    for (const value of maps) {
      if (!value || typeof value !== 'object') {
        mismatch(`${material.label} 的原图条目无效`);
      }
      const map = value as Record<string, unknown>;
      const reference = material.maps.find((item) => item.role === map.role);
      if (!reference || roles.has(reference.role)) {
        mismatch(`${material.label} 的原图类型无效或重复`);
      }
      roles.add(reference!.role);
      if (
        typeof map.sha256 !== 'string' ||
        map.sha256.toLowerCase() !== reference!.sha256 ||
        map.width !== reference!.width ||
        map.height !== reference!.height
      ) {
        mismatch(`${material.label}（${material.presetId}）的 ${reference!.role} 原图版本不同`);
      }
    }
  }
}

function licenseText(preset: MaterialPreset): string {
  const source = preset.source!;
  return `${preset.label} (${preset.id})\n\nOriginal texture source: ${source.provider}\nAsset: ${source.assetId}\nSource page: ${source.url}\nAuthors: ${source.authors.join(', ')}\nLicense: ${source.license}\nSource license: ${source.licenseUrl}\nCC0 legal code: https://creativecommons.org/publicdomain/zero/1.0/legalcode\n\nThe original texture maps are released under CC0 1.0 Universal and may be used, modified and redistributed, including within commercial products.\nOnly original asset maps are included. No website logos or promotional renders are included.\nKaPlugin Editor is not made by or endorsed by ${source.provider}.\nSee builtin-materials.json for each file's resolution, SHA-256 and material-side usage.\n`;
}

async function textRecord(zip: JSZip, path: string, text: string): Promise<BundledMaterialFile> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  zip.file(path, text);
  return {
    path,
    bytes: bytes.byteLength,
    sha256: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  };
}

/** Sequential raw-map reads, bounded per file; JPEG/PNG bytes use STORE rather than wasteful recompression. */
export async function appendBundledMaterialSources(
  zip: JSZip,
  project: Project,
  onProgress: (message: string, ratio?: number) => void = () => {},
): Promise<BundledMaterialFile[]> {
  const manifest = getBundledMaterialManifest(project);
  const files: BundledMaterialFile[] = [];
  files.push(await textRecord(zip, 'builtin-materials.json', JSON.stringify(manifest, null, 2)));
  const seen = new Map<string, string>();
  const licenses = new Set<string>();
  const total = new Set(manifest.materials.flatMap((item) => item.maps.map((map) => map.packagePath))).size;
  let completed = 0;
  for (const item of manifest.materials) {
    const preset = getMaterialPreset(item.presetId)!;
    for (const map of item.maps) {
      const previous = seen.get(map.packagePath);
      if (previous) {
        if (previous !== map.sha256) {
          throw new EditorError('BUILTIN_MATERIAL_PATH_CONFLICT', `内置材质资源路径冲突：${map.packagePath}`);
        }
        continue;
      }
      onProgress(`收集内置真实材质 ${completed}/${total} · ${item.label}`, total ? completed / total : 1);
      const blob = await loadPresetBlob(preset, map.role as MapRole);
      if (!blob) {
        throw new EditorError('BUILTIN_MATERIAL_MAP_MISSING', `内置材质 ${item.label} 缺少 ${map.role}`);
      }
      zip.file(map.packagePath, blob, { compression: 'STORE' });
      seen.set(map.packagePath, map.sha256);
      files.push({ path: map.packagePath, bytes: blob.size, sha256: map.sha256 });
      completed++;
      onProgress(`收集内置真实材质 ${completed}/${total} · ${item.label}`, total ? completed / total : 1);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    const licensePath = item.maps[0]?.packagePath.replace(/[^/]+$/, 'license.txt');
    if (licensePath && !licenses.has(licensePath)) {
      files.push(await textRecord(zip, licensePath, licenseText(preset)));
      licenses.add(licensePath);
    }
  }
  return files;
}
