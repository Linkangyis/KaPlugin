import type { Material, Project, WorkspaceState } from './types';
export const newId = (prefix: string) => `${prefix}_${globalThis.crypto.randomUUID()}`;
export function defaultMaterial(): Material {
  return {
    id: newId('material'),
    name: '牛皮卡纸',
    type: 'paper',
    color: '#c7ad82',
    backColor: '#b9a27f',
    edgeColor: '#8d7251',
    roughness: 0.92,
    textureAssetId: null,
    backTextureAssetId: null,
    textureScale: [1, 1],
    textureRotation: 0,
  };
}
export function createProject(name = '未命名工程'): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: newId('project'),
    name,
    revision: 0,
    createdAt: now,
    updatedAt: now,
    settings: {
      units: 'mm',
      defaultThickness: 2,
      clearance: 0.15,
      gridSize: 5,
      snap: true,
      background: '#282b31',
    },
    parts: [],
    modules: [],
    joints: [],
    materials: [defaultMaterial()],
    assets: [],
    steps: [],
    cameras: [],
  };
}
export function createWorkspace(): WorkspaceState {
  return {
    projects: [],
    activeProjectId: null,
    selection: [],
    view: {
      mode: 'split',
      tool: 'select',
      space: 'local',
      materialMode: 'printed',
      explosion: 0,
      labels: true,
      grid: true,
      cameraId: null,
    },
    playback: { playing: false, time: 0, stepId: null },
  };
}
