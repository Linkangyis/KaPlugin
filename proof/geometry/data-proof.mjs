// Storage/transaction proof only. Deliberately isolated from future src/ code.
import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import JSZip from 'jszip';
import { validateProfile } from './geometry-proof.mjs';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const stableId = (kind, n) => `${kind}_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const id = {
  type: 'string',
  pattern: '^[a-z]+_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
};
const tuple = (count) => ({ type: 'array', minItems: count, maxItems: count, items: { type: 'number' } });
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
});
const ref = (name) => ({ $ref: `#/definitions/${name}` });
const arrayOf = (items, minItems = 0) => ({ type: 'array', items, minItems });
const idArray = { ...arrayOf(id), uniqueItems: true };
const color = { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' };

export const projectSchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://local.invalid/kaplugineditor/proof/project-schema-v1',
  title: 'KaPluginEditor project format proposal — proof, not a released format',
  ...object({
    format: { const: 'kaplugineditor.project' },
    schemaVersion: { const: 1 },
    id,
    name: { type: 'string', minLength: 1 },
    units: { const: 'mm' },
    parts: arrayOf(ref('part')),
    materials: arrayOf(ref('material')),
    modules: arrayOf(ref('module')),
    joints: arrayOf(ref('joint')),
    assemblySteps: arrayOf(ref('step')),
    images: arrayOf(ref('image')),
    history: object({
      revision: { type: 'integer', minimum: 0 },
      lastBatchId: { anyOf: [id, { type: 'null' }] },
    }),
  }),
  definitions: {
    transform: object({ positionMm: tuple(3), quaternion: tuple(4) }),
    ring: object({ id, points: arrayOf(tuple(2), 3) }),
    profile: object({ outline: ref('ring'), holes: arrayOf(ref('ring')) }),
    feature: object({ id, kind: { enum: ['tab', 'slot'] }, polygon: arrayOf(tuple(2), 3) }),
    part: object({
      id,
      name: { type: 'string', minLength: 1 },
      profile: ref('profile'),
      thicknessMm: { type: 'number', exclusiveMinimum: 0 },
      transform: ref('transform'),
      materialId: id,
      features: arrayOf(ref('feature')),
    }),
    surface: object({
      color,
      imageId: { anyOf: [id, { type: 'null' }] },
      uvTransform: object({ offset: tuple(2), scale: tuple(2), rotationRadians: { type: 'number' } }),
    }),
    material: object({
      id,
      name: { type: 'string' },
      front: ref('surface'),
      back: ref('surface'),
      edgeColor: color,
      roughness: { type: 'number', minimum: 0, maximum: 1 },
    }),
    module: object({
      id,
      name: { type: 'string' },
      parentId: { anyOf: [id, { type: 'null' }] },
      partIds: idArray,
    }),
    jointEnd: object({ partId: id, featureId: id, frame: ref('transform') }),
    joint: object({
      id,
      kind: { const: 'tab-slot' },
      child: ref('jointEnd'),
      host: ref('jointEnd'),
      clearanceMm: { type: 'number', minimum: 0 },
    }),
    step: object({
      id,
      title: { type: 'string' },
      partIds: idArray,
      jointIds: idArray,
      movements: arrayOf(object({ partId: id, offsetMm: tuple(3), coordinateSpace: { const: 'world' } })),
    }),
    image: object({
      id,
      path: { type: 'string', pattern: '^assets/images/[a-zA-Z0-9_-]+\\.png$' },
      mimeType: { const: 'image/png' },
      byteLength: { type: 'integer', minimum: 1 },
      sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      width: { type: 'integer', minimum: 1 },
      height: { type: 'integer', minimum: 1 },
    }),
  },
};

const ajv = new Ajv({ allErrors: true, strict: true });
const validateSchema = ajv.compile(projectSchema);
function insist(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

export function validateProject(project, assets) {
  insist(validateSchema(project), `项目结构无效：${ajv.errorsText(validateSchema.errors)}`);
  const seen = new Set();
  const register = (entity, kind) => {
    insist(entity.id.startsWith(`${kind}_`), `ID类型不匹配：${entity.id}`);
    insist(!seen.has(entity.id), `重复稳定ID：${entity.id}`);
    seen.add(entity.id);
  };
  register(project, 'project');
  const maps = Object.fromEntries(
    ['parts', 'materials', 'modules', 'joints', 'assemblySteps', 'images'].map((key) => [
      key,
      new Map(project[key].map((e) => [e.id, e])),
    ]),
  );
  for (const [key, kind] of Object.entries({
    parts: 'part',
    materials: 'material',
    modules: 'module',
    joints: 'joint',
    assemblySteps: 'step',
    images: 'image',
  })) {
    project[key].forEach((e) => register(e, kind));
  }
  const checkTransform = (transform) =>
    insist(Math.abs(Math.hypot(...transform.quaternion) - 1) < 1e-6, '旋转四元数必须归一化');
  const reference = (map, key) => {
    insist(map.has(key), `引用的对象不存在：${key}`);
    return map.get(key);
  };
  for (const p of project.parts) {
    register(p.profile.outline, 'ring');
    p.profile.holes.forEach((r) => register(r, 'ring'));
    p.features.forEach((f) => register(f, 'feature'));
    validateProfile({ outline: p.profile.outline.points, holes: p.profile.holes.map((h) => h.points) });
    p.features.forEach((f) => validateProfile({ outline: f.polygon, holes: [] }));
    checkTransform(p.transform);
    reference(maps.materials, p.materialId);
  }
  const memberships = new Set();
  for (const m of project.modules) {
    if (m.parentId !== null) {
      reference(maps.modules, m.parentId);
    }
    const ancestors = new Set([m.id]);
    let cursor = m;
    while (cursor.parentId !== null) {
      insist(!ancestors.has(cursor.parentId), '模块层级存在循环');
      ancestors.add(cursor.parentId);
      cursor = reference(maps.modules, cursor.parentId);
    }
    for (const p of m.partIds) {
      reference(maps.parts, p);
      insist(!memberships.has(p), '零件重复归属模块');
      memberships.add(p);
    }
  }
  for (const j of project.joints) {
    insist(j.child.partId !== j.host.partId, '接头不能连接同一个零件');
    for (const [end, kind] of [
      [j.child, 'tab'],
      [j.host, 'slot'],
    ]) {
      const part = reference(maps.parts, end.partId);
      checkTransform(end.frame);
      insist(
        part.features.some((f) => f.id === end.featureId && f.kind === kind),
        '接头引用的插舌或槽口不存在',
      );
    }
  }
  for (const step of project.assemblySteps) {
    step.partIds.forEach((p) => reference(maps.parts, p));
    step.jointIds.forEach((j) => reference(maps.joints, j));
    step.movements.forEach((m) => {
      reference(maps.parts, m.partId);
      insist(step.partIds.includes(m.partId), '动作零件不属于该装配步骤');
    });
  }
  for (const material of project.materials) {
    for (const side of [material.front, material.back]) {
      if (side.imageId !== null) {
        reference(maps.images, side.imageId);
      }
    }
  }
  const paths = new Set();
  for (const image of project.images) {
    insist(!paths.has(image.path), '资源路径重复');
    paths.add(image.path);
    const bytes = assets.get(image.path);
    insist(bytes, `缺少图像资源：${image.path}`);
    insist(
      bytes.length === image.byteLength && sha256(bytes) === image.sha256,
      `图像完整性校验失败：${image.path}`,
    );
    insist(
      bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
      'PNG文件签名无效',
    );
    insist(
      bytes.readUInt32BE(16) === image.width && bytes.readUInt32BE(20) === image.height,
      'PNG尺寸与清单不一致',
    );
  }
  return true;
}

const LIMITS = {
  compressedBytes: 10 * 1024 * 1024,
  manifestBytes: 1024 * 1024,
  assetBytes: 5 * 1024 * 1024,
  entries: 100,
};
export async function packProject(project, assets) {
  validateProject(project, assets);
  const zip = new JSZip();
  zip.file('project.json', JSON.stringify(project, null, 2));
  for (const image of project.images) {
    zip.file(image.path, assets.get(image.path), { createFolders: false });
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function unpackProject(bytes) {
  insist(bytes.length <= LIMITS.compressedBytes, '项目包过大');
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true, createFolders: false });
  const files = Object.values(zip.files).filter((f) => !f.dir);
  insist(files.length <= LIMITS.entries, '项目包文件数量超出限制');
  for (const f of files) {
    const originalName = f.unsafeOriginalName ?? f.name;
    insist(
      originalName === f.name &&
        (f.name === 'project.json' || /^assets\/images\/[a-zA-Z0-9_-]+\.png$/.test(f.name)),
      '项目包含非法资源路径',
    );
  }
  insist(zip.file('project.json'), '缺少项目清单');
  const manifest = await zip.file('project.json').async('string');
  insist(Buffer.byteLength(manifest) <= LIMITS.manifestBytes, '项目清单过大');
  const project = JSON.parse(manifest);
  insist(validateSchema(project), `项目结构无效：${ajv.errorsText(validateSchema.errors)}`);
  const assets = new Map();
  for (const image of project.images) {
    insist(image.byteLength <= LIMITS.assetBytes, '图像资源过大');
    insist(zip.file(image.path), `缺少图像资源：${image.path}`);
    const asset = await zip.file(image.path).async('nodebuffer');
    insist(asset.length <= LIMITS.assetBytes, '图像资源过大');
    assets.set(image.path, asset);
  }
  insist(files.length === 1 + project.images.length, '项目包含未声明资源');
  validateProject(project, assets);
  return { project, assets };
}

// Snapshot-based experiment: all operations act on a detached draft; one validated commit.
export function applyBatchProof(project, assets, batch) {
  insist(batch.expectedRevision === project.history.revision, '批次版本过期');
  const draft = structuredClone(project);
  for (const operation of batch.operations) {
    const p = draft.parts.find((p) => p.id === operation.partId);
    insist(p, '批次引用的零件不存在');
    if (operation.type === 'renamePart') {
      p.name = operation.name;
    } else if (operation.type === 'setThickness') {
      p.thicknessMm = operation.thicknessMm;
    } else if (operation.type === 'movePart') {
      p.transform.positionMm = [...operation.positionMm];
    } else if (operation.type === 'removePart') {
      draft.parts = draft.parts.filter((p) => p.id !== operation.partId);
    } else {
      throw new Error('未知批次操作');
    }
  }
  draft.history = { revision: project.history.revision + 1, lastBatchId: batch.id };
  validateProject(draft, assets);
  return { project: draft, before: structuredClone(project), batchId: batch.id };
}

export function undoBatchProof(currentProject, assets, transaction, undoBatchId) {
  insist(currentProject.history.lastBatchId === transaction.batchId, '无法撤销非最新批次');
  const restored = structuredClone(transaction.before);
  restored.history = { revision: currentProject.history.revision + 1, lastBatchId: undoBatchId };
  validateProject(restored, assets);
  return restored;
}
