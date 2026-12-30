import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { getG2DesignPrototype } from '../src/io/g2-demo';
import { prepareCamPhysicalMechanism } from '../src/mechanics/g2-cam-physical-preparation';
import { preparePlanetaryPhysicalMechanism } from '../src/mechanics/g2-planetary-physical-preparation';
import {
  compileBoardGroundBoundaries,
  boardGroundContacts,
  boardGroundSurfaceSummary,
  certifyBoardGroundInterval,
} from '../src/mechanics/board-ground-boundaries';
import type { MixedBoundaryPose } from '../src/mechanics/mixed-board-boundaries';

for (const family of ['cam', 'planetary'] as const) {
  if (!process.argv[2] || process.argv[2] === family) {
    test(
      'every actual ' + family + ' board participates in ground contact and continuous free-base clearance',
      { timeout: 180000 },
      async () => {
        const files = [
          'src/mechanics/board-ground-boundaries.ts',
          'src/mechanics/board-motion-bounds.ts',
          'src/mechanics/mixed-board-boundaries.ts',
        ];
        const hashes = async () =>
          Object.fromEntries(
            await Promise.all(
              files.map(async (path) => [
                path,
                createHash('sha256')
                  .update(await readFile(path))
                  .digest('hex'),
              ]),
            ),
          );
        const beforeHashes = await hashes();
        const project = await getG2DesignPrototype(family);
        const before = JSON.stringify(project);
        const source =
          family === 'cam'
            ? await prepareCamPhysicalMechanism(project, project.mechanics!.mechanisms[0].id, {
                driveReaction: 'frame',
              })
            : await preparePlanetaryPhysicalMechanism(project, project.mechanics!.mechanisms[0].id, {
                driveReaction: 'frame',
              });
        await mkdir('tmp/board-ground-boundaries', { recursive: true });
        await writeFile(
          'tmp/board-ground-boundaries/preparation-' + family + '.json',
          JSON.stringify(
            {
              status: source.status,
              code: source.code,
              reason: source.reason,
              construction: source.construction,
              flags: process.execArgv,
            },
            null,
            2,
          ),
        );
        assert.equal(
          source.status,
          'ready',
          JSON.stringify({
            code: source.code,
            reason: source.reason,
            diagnostics: source.construction?.diagnostics,
          }),
        );
        const units = source.rigidBodies[0].motion.coordinateUnits;
        const registry = compileBoardGroundBoundaries(
          source.rigidBodies.flatMap((body) =>
            body.parts.map((part) => ({
              bodyId: body.id,
              part,
              motion: {
                kind: 'chain' as const,
                coordinateUnits: body.motion.coordinateUnits,
                operations: body.motion.operations,
              },
            })),
          ),
          units,
        );
        const summary = boardGroundSurfaceSummary(registry);
        assert.equal(summary.length, family === 'cam' ? 38 : 71);
        assert.deepEqual(
          summary.map((item) => item.partId).sort(),
          project.parts.map((part) => part.id).sort(),
        );
        const initial: MixedBoundaryPose = {
          positionWorldMm: [...source.basePositionWorldMm],
          rotationWorld: [...source.baseRotationWorld],
          coordinates: Array(units.length).fill(0),
        };
        const stationary = certifyBoardGroundInterval(registry, initial, initial, 0, {
          baseSweepAngleRad: 0,
        });
        assert.equal(stationary.status, 'passed', JSON.stringify(stationary));
        assert.equal(stationary.certifiedPoints, registry.pointCount);
        assert.equal(stationary.physicalPassed, false);
        const contacts = boardGroundContacts(registry, initial, 0, 0.6);
        assert.ok(contacts.length > 0);
        assert.ok(
          contacts.every(
            (contact) =>
              contact.normalJacobian.length === 6 + units.length &&
              contact.tangentJacobianPair!.every((row) => row.length === 6 + units.length) &&
              Math.abs(contact.pointWorldMm![1]) < 1e-8,
          ),
        );
        const changed = structuredClone(initial);
        changed.coordinates = units.map(() => 1e-5);
        const small = certifyBoardGroundInterval(registry, initial, changed, 0, { baseSweepAngleRad: 0 });
        assert.equal(small.status, 'passed', JSON.stringify(small));
        const below = structuredClone(initial);
        below.positionWorldMm[1] -= 0.01;
        const penetration = certifyBoardGroundInterval(registry, initial, below, 0, { baseSweepAngleRad: 0 });
        assert.equal(penetration.status, 'failed');
        assert.equal(penetration.code, 'ACTUAL_GROUND_OVERLAP');
        assert.ok(project.parts.some((part) => part.id === penetration.partId));
        const air = structuredClone(initial);
        const airEnd = structuredClone(changed);
        air.positionWorldMm[1] += 10;
        airEnd.positionWorldMm[1] += 9;
        assert.equal(boardGroundContacts(registry, air, 0, 0.6).length, 0);
        const falling = certifyBoardGroundInterval(registry, air, airEnd, 0, { baseSweepAngleRad: 0 });
        assert.equal(falling.status, 'passed');
        assert.equal(falling.certifiedPoints, registry.pointCount);
        assert.equal(JSON.stringify(project), before);
        assert.deepEqual(await hashes(), beforeHashes);
        await mkdir('tmp/board-ground-boundaries', { recursive: true });
        await writeFile(
          'tmp/board-ground-boundaries/actual-' + family + '.json',
          JSON.stringify(
            {
              scope:
                'Actual source and complete ground geometry only; not loaded dynamics or production acceptance.',
              physicalPassed: false,
              sourceDigest: source.sourceDigest,
              beforeHashes,
              summary,
              contactCount: contacts.length,
              stationary,
              small,
              penetration,
              falling,
            },
            null,
            2,
          ),
        );
      },
    );
  }
}
