import type { Part, Vec2, Vec3 } from '../core/types';

export type Ring = Vec2[];
export type Root = [Vec2, Vec2];
export type Face = 'front' | 'back';
export type Placement = {
  point: Vec2;
  face?: Face;
  inclination?: number;
  rotation?: number;
  reverse?: boolean;
};
export interface Feature {
  id: string;
  root: Root;
  outline: Ring;
  holes: Ring[];
  direction: Vec2;
  center: Vec2;
  width: number;
  depth: number;
  thickness: number;
  boardSpan: number;
  edgeDistances: Vec2;
  pitch?: number;
  gap?: number;
}
export type Pose = Pick<Part, 'position' | 'rotation'>;
export type Profile = Pick<Part, 'outline' | 'holes'>;
export interface NewTab {
  edgeIndex: number;
  offset?: number;
  width: number;
  depth: number;
  count?: number;
  pitch?: number;
  name?: string;
}
export interface ProjectionOptions {
  newTab?: NewTab;
  partA: string;
  partB: string;
  roots?: Root[];
  tabIds?: string[];
  placement?: Placement;
  clearance?: number;
  stockFit?: boolean;
  edge?: boolean;
  relief?: boolean;
  section?: number;
}
export interface ProjectionRequest extends Partial<ProjectionOptions> {
  projectionId?: string;
  referenceOnly?: boolean;
  moveSource?: boolean;
  connect?: boolean;
  linked?: boolean;
  useCurrent?: boolean;
  expectedRevision?: number;
}
export interface ProjectionLink {
  id: string;
  partA: string;
  partB: string;
  jointIds: string[];
  roots: Root[];
  shapes: Ring[];
  voids: Ring[][];
  relative: Pose;
  sourceThickness: number;
  hostThickness: number;
  clearance: number;
  stockFit: boolean;
  stockKey: string;
  edge: boolean;
  relief: boolean;
  referenceOnly: boolean;
  positioned: boolean;
  cuts: Ring[];
  edgeBefore?: Ring;
  edgeAfter?: Ring;
}
export type LinkState = 'reference' | 'synced' | 'unplaced' | 'stale' | 'conflict' | 'missing';
export interface Problem {
  code: string;
  message: string;
  level: 'cut' | 'fit' | 'warning';
  tabId?: string;
}
export interface TabSection {
  feature: Feature;
  entry: Ring[];
  exit: Ring[];
  middle: Ring[];
  slice: Ring[];
  envelope: Ring[];
  sweep: Ring[];
  cuts: Ring[];
  through: boolean;
  face: Face;
  angle: number;
  insertion: Vec3;
  anchorA: Vec3;
  anchorB: Vec3;
}
export interface Plan {
  sourceAfter?: Profile;
  partA: string;
  partB: string;
  pose: Pose;
  relative: Pose;
  placed: boolean;
  clearance: number;
  slots: TabSection[];
  features: Feature[];
  selectedTabIds: string[];
  problems: Problem[];
  before: Profile;
  after: Profile;
  oldCuts: Ring[];
  cuttable: boolean;
  fits: boolean;
  distance: number;
  blockedAt?: number;
  overlap?: number;
  offset: Vec3;
}
