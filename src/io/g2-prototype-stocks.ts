import type { Project } from '../core/types';

/** Nominal workshop settings, not measurements. Density/friction are never
 * inferred from material names; physics must explicitly declare/calibrate them. */
export function applyG2PrototypeStocks(project: Project): void {
  for (const stock of project.stocks ?? []) {
    stock.name = `桦木胶合板 ${stock.manufacturing.materialThickness}mm · 名义设计`;
    Object.assign(stock.manufacturing, {
      materialName: '桦木胶合板（名义，需试切标定）',
      process: 'laser',
      kerf: 0.12,
      bleed: 0,
      printDpi: 150,
    });
  }
  if (project.materials[0]) {
    Object.assign(project.materials[0], {
      name: '桦木设计外观',
      type: 'wood',
      color: '#caa36d',
      backColor: '#b78e59',
      edgeColor: '#89623a',
      roughness: 0.85,
    });
  }
}
