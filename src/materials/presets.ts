import type { MaterialType, Vec2 } from '../core/types';
import { BATTLEFIELD_MATERIAL_PRESETS } from './battlefield-presets';
import { SCANNED_MATERIAL_PRESETS } from './scanned-presets';

export interface MaterialPreset {
  id: string;
  label: string;
  category: string;
  type: MaterialType;
  description?: string;
  tags?: string[];
  scan?: { color: PresetImage; preview: PresetImage; normal?: PresetImage; roughness?: PresetImage };
  source?: {
    provider: 'Poly Haven';
    assetId: string;
    url: string;
    license: 'CC0-1.0';
    licenseUrl: string;
    authors: string[];
  };
  color: string;
  backColor: string;
  edgeColor: string;
  roughness: number;
  metalness: number;
  tileSizeMm: Vec2;
  pattern:
    | 'wood'
    | 'planks'
    | 'bark'
    | 'brick'
    | 'plaster'
    | 'concrete'
    | 'slate'
    | 'stone'
    | 'marble'
    | 'metal'
    | 'rust'
    | 'paper'
    | 'weave'
    | 'tile'
    | 'soil'
    | 'sand'
    | 'tracks'
    | 'crater'
    | 'gravel'
    | 'rubble'
    | 'cobbles'
    | 'damaged-paving'
    | 'weathered-boards'
    | 'damaged-plaster'
    | 'sandbags'
    | 'worn-steel'
    | 'scan';
  colors: [string, string, string];
  seed: number;
}
export interface PresetImage {
  path: string;
  width: number;
  height: number;
  sha256: string;
}

/** Offline, millimetre-scaled materials. The library contains no embedded image data. */
export const MATERIAL_PRESETS: ReadonlyArray<MaterialPreset> = [
  ...SCANNED_MATERIAL_PRESETS,
  {
    id: 'oak',
    label: '原色橡木',
    category: '木材',
    type: 'wood',
    color: '#b58b55',
    backColor: '#b58b55',
    edgeColor: '#967247',
    roughness: 0.68,
    metalness: 0,
    tileSizeMm: [100, 55],
    pattern: 'wood',
    colors: ['#7f582f', '#bc935b', '#ddbf88'],
    seed: 11,
  },
  {
    id: 'walnut',
    label: '深色胡桃木',
    category: '木材',
    type: 'wood',
    color: '#644630',
    backColor: '#644630',
    edgeColor: '#493427',
    roughness: 0.6,
    metalness: 0,
    tileSizeMm: [120, 65],
    pattern: 'wood',
    colors: ['#30231c', '#725039', '#a07851'],
    seed: 27,
  },
  {
    id: 'pine',
    label: '浅色松木',
    category: '木材',
    type: 'wood',
    color: '#d7bc81',
    backColor: '#d7bc81',
    edgeColor: '#ad9362',
    roughness: 0.76,
    metalness: 0,
    tileSizeMm: [100, 60],
    pattern: 'wood',
    colors: ['#ae854a', '#dbbe80', '#f0dfaf'],
    seed: 39,
  },
  {
    id: 'weathered-wood',
    label: '风化旧木',
    category: '木材',
    type: 'wood',
    color: '#8a8375',
    backColor: '#8a8375',
    edgeColor: '#625c51',
    roughness: 0.95,
    metalness: 0,
    tileSizeMm: [110, 65],
    pattern: 'wood',
    colors: ['#46453e', '#938c7a', '#c0b9a7'],
    seed: 71,
  },
  {
    id: 'wood-planks',
    label: '拼接木板',
    category: '木材',
    type: 'wood',
    color: '#a68157',
    backColor: '#a68157',
    edgeColor: '#675039',
    roughness: 0.85,
    metalness: 0,
    tileSizeMm: [120, 60],
    pattern: 'planks',
    colors: ['#60432a', '#a17d53', '#d5b584'],
    seed: 85,
  },
  {
    id: 'painted-wood',
    label: '白漆旧木板',
    category: '木材',
    type: 'wood',
    color: '#d1d4c6',
    backColor: '#d1d4c6',
    edgeColor: '#8c8d7e',
    roughness: 0.88,
    metalness: 0,
    tileSizeMm: [120, 65],
    pattern: 'planks',
    colors: ['#727667', '#c4c9ba', '#ecede2'],
    seed: 96,
  },
  {
    id: 'bark',
    label: '树皮',
    category: '木材',
    type: 'wood',
    color: '#78614e',
    backColor: '#78614e',
    edgeColor: '#48392b',
    roughness: 0.98,
    metalness: 0,
    tileSizeMm: [55, 90],
    pattern: 'bark',
    colors: ['#302d26', '#74604c', '#a59378'],
    seed: 105,
  },
  {
    id: 'brick',
    label: '红砖墙',
    category: '墙石',
    type: 'brick',
    color: '#a76040',
    backColor: '#a76040',
    edgeColor: '#7c4d39',
    roughness: 0.94,
    metalness: 0,
    tileSizeMm: [64, 32],
    pattern: 'brick',
    colors: ['#c0b3a0', '#994b31', '#c97d51'],
    seed: 122,
  },
  {
    id: 'old-brick',
    label: '旧砖墙',
    category: '墙石',
    type: 'brick',
    color: '#88614b',
    backColor: '#88614b',
    edgeColor: '#644635',
    roughness: 1,
    metalness: 0,
    tileSizeMm: [64, 32],
    pattern: 'brick',
    colors: ['#a8a091', '#664b3c', '#b6865d'],
    seed: 135,
  },
  {
    id: 'plaster',
    label: '石灰灰泥',
    category: '墙石',
    type: 'plaster',
    color: '#dfd8c9',
    backColor: '#dfd8c9',
    edgeColor: '#aaa393',
    roughness: 0.98,
    metalness: 0,
    tileSizeMm: [60, 60],
    pattern: 'plaster',
    colors: ['#b1aa98', '#dfd9ca', '#f1ece1'],
    seed: 149,
  },
  {
    id: 'concrete',
    label: '清水混凝土',
    category: '墙石',
    type: 'stone',
    color: '#93948f',
    backColor: '#93948f',
    edgeColor: '#6c6e68',
    roughness: 0.96,
    metalness: 0,
    tileSizeMm: [100, 100],
    pattern: 'concrete',
    colors: ['#555c58', '#949993', '#c1c5bc'],
    seed: 160,
  },
  {
    id: 'slate',
    label: '青灰板岩',
    category: '墙石',
    type: 'stone',
    color: '#5e6c70',
    backColor: '#5e6c70',
    edgeColor: '#37464b',
    roughness: 0.87,
    metalness: 0,
    tileSizeMm: [80, 80],
    pattern: 'slate',
    colors: ['#303d45', '#64737c', '#a9b0ae'],
    seed: 176,
  },
  {
    id: 'stone',
    label: '自然石块',
    category: '墙石',
    type: 'stone',
    color: '#939080',
    backColor: '#939080',
    edgeColor: '#655f54',
    roughness: 0.94,
    metalness: 0,
    tileSizeMm: [80, 64],
    pattern: 'stone',
    colors: ['#4f514b', '#8d8e80', '#c4bfa7'],
    seed: 181,
  },
  {
    id: 'marble',
    label: '白色大理石',
    category: '墙石',
    type: 'stone',
    color: '#e9e7e0',
    backColor: '#e9e7e0',
    edgeColor: '#b6b5ae',
    roughness: 0.24,
    metalness: 0,
    tileSizeMm: [120, 120],
    pattern: 'marble',
    colors: ['#737d82', '#d9dedb', '#f5f3ec'],
    seed: 196,
  },
  {
    id: 'brushed-metal',
    label: '拉丝铝板',
    category: '金属',
    type: 'image',
    color: '#aeb6bb',
    backColor: '#aeb6bb',
    edgeColor: '#778187',
    roughness: 0.38,
    metalness: 0.8,
    tileSizeMm: [100, 60],
    pattern: 'metal',
    colors: ['#747f89', '#b1bac0', '#e0e4e6'],
    seed: 205,
  },
  {
    id: 'rusted-metal',
    label: '锈蚀铁板',
    category: '金属',
    type: 'image',
    color: '#896044',
    backColor: '#896044',
    edgeColor: '#574735',
    roughness: 0.96,
    metalness: 0.18,
    tileSizeMm: [85, 85],
    pattern: 'rust',
    colors: ['#394542', '#875236', '#ca863f'],
    seed: 222,
  },
  {
    id: 'kraft',
    label: '牛皮纸',
    category: '纸张',
    type: 'paper',
    color: '#b6925a',
    backColor: '#b6925a',
    edgeColor: '#8b6c3d',
    roughness: 1,
    metalness: 0,
    tileSizeMm: [70, 70],
    pattern: 'paper',
    colors: ['#937243', '#bea16d', '#d6bf91'],
    seed: 236,
  },
  {
    id: 'ivory-paper',
    label: '米白纸',
    category: '纸张',
    type: 'paper',
    color: '#e4dcc5',
    backColor: '#e4dcc5',
    edgeColor: '#baaf92',
    roughness: 0.95,
    metalness: 0,
    tileSizeMm: [60, 60],
    pattern: 'paper',
    colors: ['#bcb397', '#e6dfc9', '#f7f3e3'],
    seed: 244,
  },
  {
    id: 'linen',
    label: '原色亚麻',
    category: '织物',
    type: 'image',
    color: '#b9ac8b',
    backColor: '#b9ac8b',
    edgeColor: '#8e8267',
    roughness: 1,
    metalness: 0,
    tileSizeMm: [35, 35],
    pattern: 'weave',
    colors: ['#7c7055', '#baab87', '#e1d4b5'],
    seed: 259,
  },
  {
    id: 'canvas',
    label: '军绿帆布',
    category: '织物',
    type: 'image',
    color: '#747a55',
    backColor: '#747a55',
    edgeColor: '#515739',
    roughness: 0.98,
    metalness: 0,
    tileSizeMm: [32, 32],
    pattern: 'weave',
    colors: ['#454d31', '#7a815a', '#a3aa7b'],
    seed: 266,
  },
  {
    id: 'fabric',
    label: '靛蓝粗布',
    category: '织物',
    type: 'image',
    color: '#566c7e',
    backColor: '#566c7e',
    edgeColor: '#364957',
    roughness: 1,
    metalness: 0,
    tileSizeMm: [28, 28],
    pattern: 'weave',
    colors: ['#273e53', '#567184', '#90a6b5'],
    seed: 281,
  },
  {
    id: 'ceramic-white',
    label: '白瓷砖',
    category: '陶瓷',
    type: 'tile',
    color: '#e3e6df',
    backColor: '#e3e6df',
    edgeColor: '#abaea5',
    roughness: 0.24,
    metalness: 0,
    tileSizeMm: [60, 60],
    pattern: 'tile',
    colors: ['#9b9e92', '#dee3da', '#f3f5eb'],
    seed: 295,
  },
  {
    id: 'ceramic-blue',
    label: '蓝绿釉砖',
    category: '陶瓷',
    type: 'tile',
    color: '#467b7c',
    backColor: '#467b7c',
    edgeColor: '#315657',
    roughness: 0.2,
    metalness: 0,
    tileSizeMm: [64, 64],
    pattern: 'tile',
    colors: ['#c7bda1', '#32686e', '#75a5a1'],
    seed: 303,
  },
  {
    id: 'terracotta',
    label: '赤陶方砖',
    category: '陶瓷',
    type: 'tile',
    color: '#b0744e',
    backColor: '#b0744e',
    edgeColor: '#805034',
    roughness: 0.92,
    metalness: 0,
    tileSizeMm: [80, 80],
    pattern: 'tile',
    colors: ['#c2b296', '#a15c39', '#cd9261'],
    seed: 319,
  },
  ...BATTLEFIELD_MATERIAL_PRESETS,
];

export function getMaterialPreset(id?: string | null): MaterialPreset | undefined {
  return MATERIAL_PRESETS.find((preset) => preset.id === id);
}
