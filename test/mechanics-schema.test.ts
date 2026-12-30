import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { createProject } from '../src/core/defaults';
import type { Part, Project, RevoluteMotionJoint } from '../src/core/types';
import { assertValidProject, validateProject } from '../src/core/validation';
import { EditorEngine } from '../src/core/engine';
import { decodeProject, zipProject } from '../src/io/project';
import { createEmptyMechanics } from '../src/mechanics/model';
import { mechanicsSchema, boardModuleRecipeSchema } from '../src/mechanics/schema';
import { validateMechanics, validateMechanicsReadiness } from '../src/mechanics/validation';
import { generateSpurGear } from '../src/mechanics/gear-profile';
import { generateBoardMechanismModule } from '../src/mechanics/board-modules';

const validateSchema = new Ajv({ allErrors: true, strict: true }).compile(mechanicsSchema);
const validateRecipe = new Ajv({ allErrors: true, strict: true }).compile(boardModuleRecipeSchema);
const digest = 'a'.repeat(64);
const part = (
  project: Project,
  id: string,
  outline: [number, number][],
  holes: [number, number][][] = [],
): Part => ({
  id,
  name: id,
  code: id,
  outline,
  holes,
  thickness: 2,
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  materialId: project.materials[0].id,
  moduleId: null,
  stockId: null,
  visible: true,
  locked: false,
  notes: '',
});

/** Schema/reference fixture only. Placeholder stamps and bearing-role lists are
 * deliberately not physical/manufacturing evidence; separate G0 gates own that. */
function fixture(): Project {
  const project = createProject('mechanics reference fixture');
  const profile = generateSpurGear({ teeth: 20, moduleMm: 2, boreDiameterMm: 12 });
  project.parts.push(
    part(
      project,
      'frame-part',
      [
        [-25, -25],
        [25, -25],
        [25, 25],
        [-25, 25],
      ],
      [
        [
          [-7, -7],
          [-7, 7],
          [7, 7],
          [7, -7],
        ],
      ],
    ),
    part(project, 'gear-part', profile.outline, profile.holes),
  );
  project.mechanics = createEmptyMechanics();
  Object.assign(project.mechanics, {
    requiredFeatures: ['external-spur', 'board-shaft'],
    bodies: [
      {
        id: 'frame-body',
        name: 'Frame',
        partIds: ['frame-part'],
        referencePartId: 'frame-part',
        role: 'frame',
        fixedSourceJointIds: [],
      },
      {
        id: 'rotor-body',
        name: 'Rotor',
        partIds: ['gear-part'],
        referencePartId: 'gear-part',
        role: 'rotor',
        fixedSourceJointIds: [],
      },
    ],
    shafts: [
      {
        id: 'shaft-a',
        name: 'Actual board shaft',
        bodyId: 'rotor-body',
        axis: { originMm: [0, 0, 0], axisUnit: [0, 0, 1], zeroDirectionUnit: [1, 0, 0] },
        journalPartIds: ['gear-part'],
        corePartIds: [],
        hubPartIds: [],
        collarPartIds: [],
        initialAngleRad: 0,
      },
    ],
    gears: [
      {
        id: 'gear-a',
        name: '20 teeth',
        type: 'external-spur',
        partId: 'gear-part',
        shaftId: 'shaft-a',
        phaseRad: 0,
        parameters: profile.parameters,
        generation: {
          generatorVersion: profile.generatorVersion,
          geometryDigest: digest,
          recipeDigest: digest,
          attachment: 'parametric',
        },
      },
    ],
    motionJoints: [
      {
        id: 'bearing-a',
        name: 'Revolute',
        type: 'revolute',
        bodyAId: 'frame-body',
        bodyBId: 'rotor-body',
        anchorAmm: [0, 0, 0],
        anchorBmm: [0, 0, 0],
        axisAUnit: [0, 0, 1],
        axisBUnit: [0, 0, 1],
        limitsRad: null,
        bearingSeats: [
          {
            supportPartId: 'frame-part',
            holeIndex: 0,
            journalPartIds: ['gear-part'],
            radialClearanceMm: 0.2,
          },
        ],
        axialStops: [
          { direction: 'negative', movingPartId: 'gear-part', supportPartId: 'frame-part', allowanceMm: 0.2 },
          { direction: 'positive', movingPartId: 'gear-part', supportPartId: 'frame-part', allowanceMm: 0.2 },
        ],
      },
    ],
    drives: [
      {
        id: 'drive-a',
        name: 'Hand input',
        type: 'revolute-velocity',
        shaftId: 'shaft-a',
        jointId: 'bearing-a',
        angularVelocityRadPerSec: 2 * Math.PI,
        torqueLimitNmm: 2,
      },
    ],
    mechanisms: [
      {
        id: 'mechanism-a',
        name: 'Reference train',
        bodyIds: ['frame-body', 'rotor-body'],
        shaftIds: ['shaft-a'],
        gearIds: ['gear-a'],
        meshIds: [],
        motionJointIds: ['bearing-a'],
        driveIds: ['drive-a'],
        sliderCrankIds: [],
        generatedModuleIds: [],
        frameBodyIds: ['frame-body'],
      },
    ],
  });
  return project;
}
const codes = (project: Project) =>
  validateMechanics(project)
    .filter((item) => item.severity === 'error')
    .map((item) => item.code);

test('old schemaVersion 1 projects remain unchanged without mechanics and fresh empty models do not share arrays', () => {
  const project = createProject('legacy');
  const before = JSON.stringify(project);
  assert.deepEqual(validateMechanics(project), []);
  assertValidProject(project);
  assert.equal(project.mechanics, undefined);
  assert.equal(JSON.stringify(project), before);
  const a = createEmptyMechanics();
  const b = createEmptyMechanics();
  a.requiredFeatures.push('external-spur');
  assert.deepEqual(b.requiredFeatures, []);
  assert.equal(validateSchema(b), true);
});

test('strict mechanics schema and whole-project validation accept a complete reference graph', () => {
  const project = fixture();
  const before = JSON.stringify(project);
  assert.equal(validateSchema(project.mechanics), true, JSON.stringify(validateSchema.errors));
  assert.deepEqual(codes(project), []);
  assertValidProject(project);
  assert.equal(JSON.stringify(project), before, 'reference validation is read only');
});

test('JSON, ZIP and engine import preserve all mechanics IDs, normalized parameters and design coordinates', async () => {
  const project = fixture();
  const before = JSON.stringify(project);
  const json = await decodeProject(new Blob([before], { type: 'application/json' }), 'project.json');
  const zipped = await decodeProject(await zipProject(project), 'project.kaproj');
  // JSON deliberately canonicalizes IEEE -0 to 0; exact serialized coordinates,
  // rather than that irrelevant sign bit, are the saved-manufacturing contract.
  assert.equal(JSON.stringify(json), before);
  assert.equal(JSON.stringify(zipped), before);
  assertValidProject(zipped);
  const engine = new EditorEngine();
  const imported = await engine.execute('kap_project_import_data', { project: zipped });
  assert.equal(imported.id, project.id);
  assert.deepEqual(engine.getProject(project.id).mechanics, project.mechanics);
  assert.equal(JSON.stringify(project), before);
});

test('strict schema refuses unknown fields, versions, missing tuples and nonfinite values instead of dropping them', () => {
  const project = fixture();
  for (const mutate of [
    (p: Project) => {
      (p.mechanics as any).schemaVersion = 2;
    },
    (p: Project) => {
      (p.mechanics as any).hiddenCylinderMeshes = [];
    },
    (p: Project) => {
      (p.mechanics!.shafts[0].axis.axisUnit as any) = [0, 1];
    },
    (p: Project) => {
      p.mechanics!.shafts[0].initialAngleRad = Infinity;
    },
  ]) {
    const candidate = structuredClone(project);
    mutate(candidate);
    assert.equal(validateSchema(candidate.mechanics), false);
  }
  assert.equal(
    validateMechanics({ ...project, mechanics: { ...project.mechanics!, schemaVersion: 2 } as never })[0]
      .code,
    'UNSUPPORTED_MECHANICS_VERSION',
  );
});

test('mechanical entity IDs are globally unique against every existing project collection', () => {
  const project = fixture();
  for (const id of [
    project.id,
    project.parts[0].id,
    project.materials[0].id,
    project.mechanics!.bodies[0].id,
  ]) {
    const candidate = structuredClone(project);
    candidate.mechanics!.gears[0].id = id;
    assert.ok(codes(candidate).includes('MECHANICS_DUPLICATE_ID'));
    assert.ok(
      validateProject(candidate).some((item) => item.code === 'MECHANICS_DUPLICATE_ID'),
      'whole-project gate must include mechanics IDs',
    );
  }
});

test('body membership, reference parts and shaft/gear references cannot point outside real Parts', () => {
  const project = fixture();
  const duplicateBody = structuredClone(project);
  duplicateBody.mechanics!.bodies[0].partIds.push('gear-part');
  assert.ok(codes(duplicateBody).includes('MECHANICS_BODY_MEMBERSHIP_CONFLICT'));
  const wrongReference = structuredClone(project);
  wrongReference.mechanics!.bodies[0].referencePartId = 'gear-part';
  assert.ok(codes(wrongReference).includes('MECHANICS_REFERENCE_PART_NOT_MEMBER'));
  for (const mutate of [
    (p: Project) => {
      p.mechanics!.shafts[0].bodyId = 'absent';
    },
    (p: Project) => {
      p.mechanics!.shafts[0].journalPartIds = ['frame-part'];
    },
    (p: Project) => {
      p.mechanics!.gears[0].partId = 'absent';
    },
    (p: Project) => {
      p.mechanics!.gears[0].shaftId = 'absent';
    },
  ]) {
    const candidate = structuredClone(project);
    mutate(candidate);
    assert.ok(codes(candidate).length > 0);
  }
});

test('axis degeneracy, nonorthogonal angle zero and wrong drive rotational DOF are rejected', () => {
  for (const axis of [
    [0, 0, 0],
    [0, 0, 2],
  ] as [number, number, number][]) {
    const project = fixture();
    project.mechanics!.shafts[0].axis.axisUnit = axis;
    assert.ok(codes(project).includes('MECHANICS_INVALID_AXIS'));
  }
  const parallelZero = fixture();
  parallelZero.mechanics!.shafts[0].axis.zeroDirectionUnit = [0, 0, 1];
  assert.ok(codes(parallelZero).includes('MECHANICS_INVALID_AXIS'));
  const driveAxis = fixture();
  (driveAxis.mechanics!.motionJoints[0] as RevoluteMotionJoint).axisBUnit = [0, 1, 0];
  assert.ok(codes(driveAxis).includes('MECHANICS_DRIVE_DOF_MISMATCH'));
});

test('bearing hole deletion, wrong support body and duplicate drives are structural errors', () => {
  const deletedHole = fixture();
  deletedHole.parts[0].holes = [];
  assert.ok(codes(deletedHole).includes('MECHANICS_INVALID_HOLE_REFERENCE'));
  const wrongSeat = fixture();
  (wrongSeat.mechanics!.motionJoints[0] as RevoluteMotionJoint).bearingSeats[0].supportPartId = 'gear-part';
  assert.ok(codes(wrongSeat).includes('MECHANICS_PART_NOT_BODY_MEMBER'));
  const extraDrive = fixture();
  extraDrive.mechanics!.drives.push({ ...extraDrive.mechanics!.drives[0], id: 'drive-b' });
  assert.ok(codes(extraDrive).includes('MECHANICS_MULTIPLE_DRIVES'));
});

test('explicit fixed DOFs never infer glue from a through-tab name', () => {
  const project = fixture();
  project.joints.push({
    id: 'named-tab',
    name: '贯穿承力插接',
    type: 'tab-slot',
    partA: 'frame-part',
    partB: 'gear-part',
    anchorA: [0, 0, 0],
    anchorB: [0, 0, 0],
    clearance: 0.1,
    notes: '承力插接',
  });
  project.mechanics!.motionJoints.push({
    id: 'fake-fixed',
    name: '固定',
    type: 'fixed',
    bodyAId: 'frame-body',
    bodyBId: 'rotor-body',
    anchorAmm: [0, 0, 0],
    anchorBmm: [0, 0, 0],
    sourceJointIds: ['named-tab'],
  });
  const before = JSON.stringify(project);
  assert.ok(codes(project).includes('MECHANICS_FIXED_SOURCE_NOT_EXPLICIT'));
  assert.ok(codes(project).includes('MECHANICS_DOF_FIXED_TOGETHER'));
  assert.equal(JSON.stringify(project), before);
  assert.equal(project.joints[0].type, 'tab-slot');
});

test('unbound or unfinished assemblies can be saved as drafts but cannot pass structural readiness', () => {
  const project = fixture();
  project.mechanics!.gears[0].shaftId = null;
  project.mechanics!.drives = [];
  project.mechanics!.mechanisms[0].driveIds = [];
  assert.deepEqual(codes(project), []);
  assertValidProject(project);
  assert.ok(
    validateMechanics(project).some(
      (item) => item.severity === 'warning' && item.code === 'MECHANICS_DRAFT_GEAR_UNBOUND',
    ),
  );
  assert.ok(
    validateMechanicsReadiness(project).some(
      (item) => item.severity === 'error' && item.code === 'MECHANICS_DRAFT_GEAR_UNBOUND',
    ),
  );
});

test('feature declarations reflect actual contents and unsupported G2 mechanisms are explicitly rejected', () => {
  const missing = fixture();
  missing.mechanics!.requiredFeatures = [];
  assert.ok(codes(missing).includes('MECHANICS_FEATURE_DECLARATION_MISSING'));
  const future = fixture();
  future.mechanics!.requiredFeatures.push('planetary');
  assert.ok(codes(future).includes('UNSUPPORTED_MECHANICS_FEATURE'));
});

test('board generator schemas retain all geometry inputs including discretization rather than silently ignoring fields', () => {
  const recipe = {
    type: 'square-pin',
    widthMm: 3,
    journalDiameterMm: 8,
    discCount: 4,
    collarDiameterMm: 12,
    stockId: null,
    chordToleranceMm: 0.01,
  };
  assert.equal(validateRecipe(recipe), true, JSON.stringify(validateRecipe.errors));
  assert.equal(validateRecipe({ ...recipe, hiddenMetalBearing: true }), false);
  const { chordToleranceMm: omitted, ...incomplete } = recipe;
  assert.equal(validateRecipe(incomplete), false);
});

function generatedFixture(): Project {
  const project = createProject('generated shaft metadata');
  const geometry = generateBoardMechanismModule(
    {
      prefix: 'generated-parts',
      stockId: null,
      materialId: project.materials[0].id,
      thicknessMm: 2,
      center: [0, 0, 0],
    },
    { type: 'shaft-stack', discCount: 2 },
  );
  const uiModule = {
    id: 'ui-module',
    name: 'Visible grouping',
    color: '#cfb995',
    partIds: geometry.parts.map((part) => part.id),
    notes: '',
  };
  project.parts = geometry.parts.map((part) => ({ ...part, moduleId: uiModule.id }));
  project.modules = [uiModule];
  project.joints = geometry.glueJoints;
  project.mechanics = createEmptyMechanics();
  project.mechanics.requiredFeatures = ['board-shaft'];
  project.mechanics.bodies = geometry.rigidGroups.map((group) => ({
    id: `body-${group.key}`,
    name: group.key,
    partIds: group.partIds,
    referencePartId: group.referencePartId,
    role: group.role,
    fixedSourceJointIds: group.fixedSourceJointIds,
  }));
  project.mechanics.generatedModules = [
    {
      id: 'generator-record',
      name: 'Complete shaft recipe',
      recipe: geometry.recipe,
      partIds: geometry.parts.map((part) => part.id),
      referencePartId: geometry.referencePartId,
      moduleId: uiModule.id,
      sourceJointIds: geometry.glueJoints.map((joint) => joint.id),
      generatorVersion: geometry.generatorVersion,
      partGeometryDigests: geometry.parts.map((part) => ({ partId: part.id, geometryDigest: digest })),
      attachment: 'parametric',
    },
  ];
  return project;
}

test('real generated board metadata preserves every member, distinct UI module ID and complete normalized recipe', async () => {
  const project = generatedFixture();
  const saved = JSON.stringify(project);
  assert.deepEqual(codes(project), []);
  assertValidProject(project);
  const restored = await decodeProject(await zipProject(project), 'generated.kaproj');
  assert.equal(JSON.stringify(restored), saved);
  assert.deepEqual(
    restored.mechanics!.generatedModules[0].recipe,
    project.mechanics!.generatedModules[0].recipe,
  );
  assert.equal(restored.mechanics!.generatedModules[0].referencePartId, project.parts[0].id);
  assert.notEqual(
    restored.mechanics!.generatedModules[0].id,
    restored.mechanics!.generatedModules[0].moduleId,
  );
});

test('generated modules cannot omit member stamps, reference a foreign Part, stale stock or deleted UI grouping', () => {
  const original = generatedFixture();
  const missingStamp = structuredClone(original);
  missingStamp.mechanics!.generatedModules[0].partGeometryDigests.pop();
  assert.ok(codes(missingStamp).includes('MECHANICS_GENERATED_DIGEST_MISSING'));
  const duplicateStamp = structuredClone(original);
  duplicateStamp.mechanics!.generatedModules[0].partGeometryDigests.push({
    ...duplicateStamp.mechanics!.generatedModules[0].partGeometryDigests[0],
    geometryDigest: 'b'.repeat(64),
  });
  assert.ok(codes(duplicateStamp).includes('MECHANICS_GENERATED_DIGEST_DUPLICATE'));
  const foreign = structuredClone(original);
  foreign.mechanics!.generatedModules[0].referencePartId = 'absent';
  assert.ok(codes(foreign).includes('MECHANICS_REFERENCE_PART_NOT_MEMBER'));
  const stock = structuredClone(original);
  stock.mechanics!.generatedModules[0].recipe.stockId = 'deleted-stock';
  assert.ok(codes(stock).includes('MECHANICS_INVALID_REFERENCE'));
  const grouping = structuredClone(original);
  grouping.modules = [];
  assert.ok(codes(grouping).includes('MECHANICS_INVALID_REFERENCE'));
});

test('multi-board body grouping without declared glue stays a draft and cannot pass structural readiness', () => {
  const project = generatedFixture();
  project.mechanics!.bodies[0].fixedSourceJointIds = [];
  assert.deepEqual(codes(project), []);
  assertValidProject(project);
  assert.ok(
    validateMechanicsReadiness(project).some(
      (item) => item.code === 'MECHANICS_DRAFT_BODY_FIXED_EVIDENCE' && item.severity === 'error',
    ),
  );
});
