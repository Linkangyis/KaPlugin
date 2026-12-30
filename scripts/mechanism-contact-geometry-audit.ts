import polygonClipping from 'polygon-clipping';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Vec2 } from '../src/core/types';
import { signedArea } from '../src/core/geometry';
import { convexPolygons, convexPrisms } from '../src/physics/colliders';
import { gearContactFixture } from './mechanism-gear-contact-probe';
import { readFile } from 'node:fs/promises';

const transform = (ring: Vec2[], a: number, dx = 0): Vec2[] =>
  ring.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + dx, x * Math.sin(a) + y * Math.cos(a)]);
const areaOf = (polys: polygonClipping.MultiPolygon) =>
  polys.reduce(
    (sum, poly) =>
      sum + poly.reduce((a, ring, i) => a + (i ? -1 : 1) * Math.abs(signedArea(ring as Vec2[])), 0),
    0,
  );
const intersection = (a: Vec2[], b: Vec2[]) => areaOf(polygonClipping.intersection([a], [b]));
const near = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-8;

function edgeClassification(poly: Vec2[], outline: Vec2[], holes: Vec2[][]) {
  return poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length];
    const match = [outline, ...holes].flatMap((ring, ringIndex) =>
      ring.flatMap((p, edgeIndex) => {
        const q = ring[(edgeIndex + 1) % ring.length];
        return (near(a, p) && near(b, q)) || (near(b, p) && near(a, q))
          ? [{ ring: ringIndex === 0 ? 'outer' : `hole-${ringIndex - 1}`, edgeIndex }]
          : [];
      }),
    );
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return {
      edgeIndex: i,
      a,
      b,
      lengthMm: l,
      outwardNormalLocal: [(b[1] - a[1]) / l, -(b[0] - a[0]) / l],
      boundary: match[0] ?? null,
      internal: match.length === 0,
    };
  });
}

function boundaryDistances(p: Vec2, ring: Vec2[]) {
  return ring
    .map((a, edgeIndex) => {
      const b = ring[(edgeIndex + 1) % ring.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const lengthMm = Math.hypot(dx, dy);
      const fraction = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthMm ** 2));
      return {
        edgeIndex,
        fraction,
        distanceMm: Math.hypot(p[0] - a[0] - fraction * dx, p[1] - a[1] - fraction * dy),
        outwardNormalLocal: [dy / lengthMm, -dx / lengthMm] as Vec2,
      };
    })
    .sort((a, b) => a.distanceMm - b.distanceMm);
}

async function snapshotContacts(inputDelta: number, outputDelta: number) {
  await RAPIER.init();
  const fixture = gearContactFixture();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    world.timestep = 1e-8;
    world.integrationParameters.lengthUnit = 1000;
    world.integrationParameters.normalizedPredictionDistance = 0.0002;
    const colliders = fixture.map((setup, i) => {
      const angle = setup.phase + (i === 0 ? inputDelta : outputDelta);
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(i ? 60 : 0, 0, 0)
          .lockTranslations()
          .lockRotations(),
      );
      const cells = convexPrisms(setup.gear, 1).map(
        (vertices) => RAPIER.ColliderDesc.convexHull(vertices)!.shape,
      );
      const shape = RAPIER.ColliderDesc.compound(
        cells,
        cells.map(() => ({ x: 0, y: 0, z: 0 })),
        cells.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
      );
      return world.createCollider(
        shape
          .setRotation({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) })
          .setDensity(1)
          .setContactSkin(0),
        body,
      );
    });
    world.step();
    const result: object[] = [];
    world.contactPair(colliders[0], colliders[1], (m, flipped) => {
      result.push({
        cellA: m.subshape1(),
        cellB: m.subshape2(),
        flipped,
        normal: m.normal(),
        localNormalA: m.localNormal1(),
        localNormalB: m.localNormal2(),
        contacts: Array.from({ length: m.numContacts() }, (_, i) => ({
          distance: m.contactDist(i),
          pointA: m.localContactPoint1(i),
          pointB: m.localContactPoint2(i),
          featureA: m.contactFid1(i),
          featureB: m.contactFid2(i),
        })),
      });
    });
    return result;
  } finally {
    world.free();
  }
}

const peakFlagIndex = process.argv.indexOf('--peak');
const peakSource =
  peakFlagIndex >= 0
    ? (JSON.parse(await readFile(process.argv[peakFlagIndex + 1], 'utf8')) as {
        deepestContactSubshapes?: [number, number];
        deepestContact: {
          localPoint1: number[];
          localPoint2: number[];
          normal: number[];
          flipped?: boolean;
          bodyStates: { angleRad: number; partId: string }[];
        };
      })
    : null;
if (peakSource?.deepestContact.flipped) {
  throw new Error('This probe audit requires unflipped CONTACT-A / CONTACT-B manifold records.');
}
const fixture = gearContactFixture();
const cells = fixture.map((s) => convexPolygons(s.gear));
const originalIndices = peakSource?.deepestContactSubshapes ?? [76, 98];
const classified = fixture.map((s, i) => ({
  partId: s.gear.id,
  cellCount: cells[i].length,
  selectedIndex: originalIndices[i],
  selectedAreaMm2: Math.abs(signedArea(cells[i][originalIndices[i]])),
  selected: cells[i][originalIndices[i]],
  edges: edgeClassification(cells[i][originalIndices[i]], s.gear.outline, s.gear.holes),
}));
const finiteArgument = (argument: string | undefined, fallback: number) =>
  argument !== undefined && Number.isFinite(Number(argument)) ? Number(argument) : fallback;
const inputDelta =
  peakSource?.deepestContact.bodyStates[0].angleRad ?? finiteArgument(process.argv[2], 0.27939);
const outputDelta =
  peakSource?.deepestContact.bodyStates[1].angleRad ?? finiteArgument(process.argv[3], -0.14196);
const phase = fixture[1].phase;
const positions = { inputDelta, outputDelta, phaseErrorRad: outputDelta + inputDelta / 2 };
const actual = fixture.map((s, i) =>
  transform(s.gear.outline, s.phase + (i === 0 ? inputDelta : outputDelta), i ? 60 : 0),
);
const nominal = [actual[0], transform(fixture[1].gear.outline, phase - inputDelta / 2, 60)];
const selected = fixture.map((s, i) =>
  transform(cells[i][originalIndices[i]], s.phase + (i === 0 ? inputDelta : outputDelta), i ? 60 : 0),
);
const allCellIntersections = cells[0].flatMap((a, indexA) =>
  cells[1].flatMap((b, indexB) => {
    const area = intersection(transform(a, inputDelta), transform(b, phase + outputDelta, 60));
    return area > 1e-9 ? [{ indexA, indexB, areaMm2: area }] : [];
  }),
);
const peakBoundaryEvidence = peakSource
  ? fixture.map((s, i) => {
      const contact = peakSource.deepestContact;
      const p = (i ? contact.localPoint2 : contact.localPoint1).slice(0, 2) as Vec2;
      const direction = contact.normal.slice(0, 2).map((n) => (i ? -n : n)) as Vec2;
      const angle = s.phase + (i ? outputDelta : inputDelta);
      const c = Math.cos(angle);
      const sin = Math.sin(angle);
      const localNormal: Vec2 = [
        direction[0] * c + direction[1] * sin,
        -direction[0] * sin + direction[1] * c,
      ];
      const nearest = boundaryDistances(p, s.gear.outline).slice(0, 2);
      return {
        partId: s.gear.id,
        contactLocalXY: p,
        nearestExternalEdges: nearest,
        observedLocalNormal: localNormal,
        normalDots: nearest.map(
          (edge) => edge.outwardNormalLocal[0] * localNormal[0] + edge.outwardNormalLocal[1] * localNormal[1],
        ),
        conclusion:
          nearest[0].distanceMm < 1e-5
            ? 'contact lies on the ACTUAL external tooth boundary, not an internal decomposition face'
            : 'contact is not verified on the actual external boundary',
      };
    })
  : undefined;
const full = process.argv.includes('--full');
const contacts = full ? await snapshotContacts(inputDelta, outputDelta) : undefined;
console.log(
  JSON.stringify(
    {
      positions,
      scope:
        'Read-only fixed-parallel-axis planar geometry audit; snapshot colliders are fully locked to measure contacts, not to validate physical motion.',
      wholeOutlineOverlapMm2: intersection(actual[0], actual[1]),
      nominalOutlineOverlapMm2: intersection(nominal[0], nominal[1]),
      selectedCellOverlapMm2: intersection(selected[0], selected[1]),
      allCellIntersections,
      peakBoundaryEvidence,
      classified: full
        ? classified
        : classified.map((c) => ({
            partId: c.partId,
            cellCount: c.cellCount,
            selectedIndex: c.selectedIndex,
            externalEdges: c.edges.filter((e) => !e.internal).length,
            internalEdges: c.edges
              .filter((e) => e.internal)
              .map((e) => ({ index: e.edgeIndex, a: e.a, b: e.b })),
          })),
      ...(full
        ? { contacts }
        : {
            note: 'Use --full to include complete convex-cell edges and all freshly computed Rapier contact manifolds.',
          }),
    },
    null,
    2,
  ),
);
