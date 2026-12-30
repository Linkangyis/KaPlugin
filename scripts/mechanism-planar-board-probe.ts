import fs from 'node:fs/promises';
import path from 'node:path';
import { gearContactFixture } from './mechanism-gear-contact-probe';
import { runPlanarContactProbe } from '../src/mechanics/planar-contact';
import { inspectSolidIntersections } from '../src/manufacturing/solid-inspection';
import type { Part } from '../src/core/types';
import { inspectFixedAxisFrameEnvelopes } from '../src/mechanics/rotation-envelope';

/** G0 positive contact proof. Every rotating board, not only the gear face, is a member. */
export function runPlanarBoardProbe(durationSec = 2.2, inputRpm = 60) {
  const setup = gearContactFixture();
  const source = JSON.stringify(setup);
  const originalParts = setup.flatMap((item) => [...item.rotor.parts, ...item.frame.parts]);
  const initial = inspectSolidIntersections({ parts: originalParts });
  if (initial.status !== 'passed') {
    throw new Error('The nominal 32-board contact fixture has material intersections.');
  }
  const frameParts = setup.flatMap((item) => item.frame.parts);
  const frameEnvelope = inspectFixedAxisFrameEnvelopes(
    setup.map((item) => ({
      id: item.prefix,
      axisWorldMm: [item.center[0], item.center[1]],
      parts: item.rotor.parts,
    })),
    frameParts,
  );
  if (frameEnvelope.status !== 'passed') {
    throw new Error('The full-rotation board/frame envelope was not certified.');
  }
  const partAtAngle = (part: Part, index: number, angle: number): Part => {
    const axis = setup[index].center;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const x = part.position[0] - axis[0];
    const y = part.position[1] - axis[1];
    return {
      ...part,
      position: [axis[0] + x * c - y * s, axis[1] + x * s + y * c, part.position[2]],
      rotation: [part.rotation[0], part.rotation[1], part.rotation[2] + (angle * 180) / Math.PI],
    };
  };
  let independentlySampledStates = 0;
  let maximumSampledMaterialPenetrationMm = 0;
  let acceptedStep = 0;
  const physical = runPlanarContactProbe({
    rotors: [
      { id: 'all-board-input', axisWorldMm: [0, 70], parts: setup[0].rotor.parts, densityKgM3: 700 },
      { id: 'all-board-output', axisWorldMm: [60, 70], parts: setup[1].rotor.parts, densityKgM3: 700 },
    ],
    motor: {
      rotorId: 'all-board-input',
      targetAngularVelocityRadPerSec: (inputRpm * Math.PI * 2) / 60,
      velocityGainPerSec: 40,
      torqueLimitNmm: 2,
    },
    durationSec,
    stepSec: 1 / 2000,
    contactSkinMm: 0.003,
    maximumCorrectionMm: 0.01,
    onStep(sample) {
      acceptedStep++;
      // This sampled independent 3D audit complements, and does not replace, the
      // solver's complete, simultaneously rotating interval certificates.
      if (acceptedStep % 100 !== 0 && sample.timeSec < durationSec - 1e-10) {
        return;
      }
      const parts = [
        ...frameParts,
        ...setup.flatMap((item, index) =>
          item.rotor.parts.map((part) => partAtAngle(part, index, sample.angleDeltaRad[index])),
        ),
      ];
      const solids = inspectSolidIntersections({ parts });
      if (solids.status === 'error') {
        throw new Error('Independent 3D material audit did not complete.');
      }
      independentlySampledStates++;
      maximumSampledMaterialPenetrationMm = Math.max(
        maximumSampledMaterialPenetrationMm,
        solids.maxPenetrationMm ?? 0,
      );
    },
  });
  if (JSON.stringify(setup) !== source) {
    throw new Error('A physical probe changed manufacturing board geometry.');
  }
  const [inputAngle, outputAngle] = physical.angleDeltaRad;
  return {
    scope:
      '32 manufactured boards; two prevalidated glued rotors; ideal fixed parallel Z bearings and bench-clamped board frames; friction=0; no material-strength or free-standing-product claim',
    physical,
    actualBoardCount: originalParts.length,
    rotatingBoardCount: setup.reduce((sum, item) => sum + item.rotor.parts.length, 0),
    independentExpectation: {
      ratio: -0.5,
      actualRatio: inputAngle === 0 ? null : outputAngle / inputAngle,
      phaseErrorRad: outputAngle + inputAngle / 2,
      inputTurns: inputAngle / (2 * Math.PI),
      outputTurns: outputAngle / (2 * Math.PI),
    },
    frameEnvelope,
    independentlySampledStates,
    maximumSampledMaterialPenetrationMm,
  };
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/mechanism-planar-board-probe.ts')) {
  const report = runPlanarBoardProbe(Number(process.argv[2]) || 2.2, Number(process.argv[3]) || 60);
  const directory = path.resolve('tmp/mechanism-planar-contact');
  await fs.mkdir(directory, { recursive: true });
  const output = path.join(directory, `board-${new Date().toISOString().replaceAll(/[:.]/g, '-')}.json`);
  await fs.writeFile(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ output, ...report }, null, 2));
}
