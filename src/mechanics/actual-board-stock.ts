import type { Part, Project } from '../core/types';
import { getPartManufacturing } from '../manufacturing/stocks';

/** Resolve stock by the SAME contract as cutting/packing/BOM: an omitted or
 * null Part.stockId selects the project's actual default manufacturing stock.
 * A missing named stock never falls back. This is only a source diagnostic,
 * not a geometry, construction, mass or production certificate. */
export function actualBoardStockIssue(
  project: Project,
  part: Part,
  thicknessToleranceMm = 0.001,
): string | null {
  if (!Number.isFinite(thicknessToleranceMm) || thicknessToleranceMm < 0) {
    throw new Error('Stock thickness tolerance must be finite and nonnegative.');
  }
  if (part.stockId != null) {
    if (typeof part.stockId !== 'string' || !part.stockId) {
      return 'Board ' + part.id + ' has an invalid production stock ID.';
    }
    const matching = (project.stocks ?? []).filter((stock) => stock.id === part.stockId);
    if (matching.length !== 1) {
      return (
        'Board ' + part.id + ' must refer to exactly one existing production stock: ' + part.stockId + '.'
      );
    }
  }
  const settings = getPartManufacturing(project, part);
  const thickness = settings.materialThickness;
  if (
    !Number.isFinite(thickness) ||
    thickness <= 0 ||
    !Number.isFinite(part.thickness) ||
    part.thickness <= 0
  ) {
    return 'Board ' + part.id + ' and its effective production stock must have positive finite thickness.';
  }
  if (Math.abs(part.thickness - thickness) > thicknessToleranceMm) {
    return (
      'Board ' +
      part.id +
      ' thickness ' +
      part.thickness +
      ' mm differs from its ' +
      (part.stockId == null ? 'default' : 'selected') +
      ' production stock ' +
      thickness +
      ' mm.'
    );
  }
  return null;
}
