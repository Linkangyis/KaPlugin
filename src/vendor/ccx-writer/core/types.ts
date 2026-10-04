import type {BBox, Path, Point, Trafo} from './geometry.js';

/** UniConvertor's style arrays are retained so numeric values are never normalized. */
export type Style = any[];
export interface Curve {
  kind: 'curve';
  paths: Path[];
  trafo: Trafo;
  style: Style;
  strokeTrafo: Trafo | null;
  bbox: BBox;
  /** Original full ellipse, retained only in SVG preservation mode. */
  ellipse?: {center:Point; radii:Point; trafo:Trafo};
}
export interface Group {
  kind: 'group';
  children: ShapeNode[];
  bbox: BBox;
  container?: boolean;
}
export type ShapeNode = Curve | Group;
export interface Layer {name: string; children: ShapeNode[];}
export interface SvgDocument {
  layers: Layer[];
  metadata?: any[];
  width: number;
  height: number;
}
