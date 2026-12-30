import type { Joint, Part, Vec3 } from '../../src/core/types';
import { localToWorld, worldToLocal } from '../../src/core/geometry';
import { generateBearingFrame, generateLaminatedShaft } from '../../src/mechanics/board-components';
import { generateSpurGear } from '../../src/mechanics/gear-profile';

/** Shared, browser-safe 32-board G0 fixture. Frames are declared bench-clamped. */
export function gearContactFixture(separated = false, wrongPhase = false) {
  const setups = [
    { prefix: 'CONTACT-A', teeth: 20, center: [0, 70, 0] as Vec3, phase: 0 },
    {
      prefix: 'CONTACT-B',
      teeth: 40,
      center: [separated ? 70 : 60, 70, 0] as Vec3,
      phase: Math.PI + (wrongPhase ? 0 : Math.PI / 40),
    },
  ];
  return setups.map((setup) => {
    const context = { ...setup, stockId: 'g0-wood-3mm', materialId: 'g0-wood', thicknessMm: 3 };
    const rotor = generateLaminatedShaft(context, { diameterMm: 12, layerCount: 10, collarDiameterMm: 20 });
    const frame = generateBearingFrame(
      { ...context, prefix: setup.prefix + '-FRAME' },
      {
        shaftDiameterMm: 12,
        radialClearanceMm: 0.2,
        shaftLengthMm: 30,
        axialClearanceMm: 0.2,
        supportWidthMm: 40,
        supportHeightMm: setup.teeth === 40 ? 96 : 54,
        baseWidthMm: 40,
        baseDepthMm: 70,
      },
    );
    const profile = generateSpurGear({
      teeth: setup.teeth,
      moduleMm: 2,
      boreDiameterMm: 12.4,
      backlashMm: 0.12,
    });
    const gear: Part = {
      id: setup.prefix + '-GEAR',
      code: setup.prefix + '-GEAR',
      name: `${setup.teeth} tooth manufactured gear`,
      outline: profile.outline,
      holes: profile.holes,
      thickness: 3,
      stockId: context.stockId,
      materialId: context.materialId,
      position: [setup.center[0], setup.center[1], 19.5],
      rotation: [0, 0, (setup.phase * 180) / Math.PI],
      moduleId: null,
      visible: true,
      locked: false,
      notes: 'Nominal generated tooth profile; not an ideal gear ratio constraint.',
    };
    const collar = rotor.parts.find((part) => part.id === rotor.collarPartIds[1])!;
    const glueWorld = localToWorld(gear, [8, 0, -1.5]);
    const glue: Joint = {
      id: setup.prefix + '-GEAR-GLUE',
      name: 'explicit gear annular face glue',
      type: 'glue',
      partA: collar.id,
      partB: gear.id,
      anchorA: worldToLocal(collar, glueWorld),
      anchorB: [8, 0, -1.5],
      clearance: 0,
      notes: 'Only the real collar/gear annulus is glued; no bearing or other gear is fixed.',
    };
    rotor.parts.push(gear);
    rotor.glueJoints.push(glue);
    return { ...setup, rotor, frame, gear };
  });
}
