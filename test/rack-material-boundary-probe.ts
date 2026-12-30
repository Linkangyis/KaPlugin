/** Real staged source/mass/contact/material regression shared by static browser and diagnostic hosts. */
export async function runRackMaterialBoundaryProbe() {
  const phase = (label: string) =>
    console.log('RACK_PHASE ' + JSON.stringify({ label, ms: performance.now() }));
  phase('imports');
  const { EditorEngine } = await import('../src/core/engine');
  const { createG2MechanismDemo } = await import('../src/io/g2-demo');
  const { prepareRackPhysicalMechanism, assembleRackFloatingMass } =
    await import('../src/mechanics/g2-rack-physical-preparation');
  const {
    createRackMaterialBoundaries,
    queryRackMaterialContacts,
    queryRackTrialMaterialContacts,
    certifyRackMaterialInterval,
    sampleRackMaterialParts,
  } = await import('../src/mechanics/g2-rack-material-boundaries');
  const { solveFloatingNormalContacts } = await import('../src/mechanics/floating-base-physics');
  const THREE = await import('three');
  phase('demo');
  const engine = new EditorEngine();
  const demo = await createG2MechanismDemo(engine, 'rack');
  const project = engine.getProject(demo.projectId);
  const before = JSON.stringify(project);
  phase('source-mass');
  const prepared = await prepareRackPhysicalMechanism(project, demo.mechanismId, { driveReaction: 'frame' });
  if (prepared.status !== 'ready') {
    return { status: prepared.status, code: prepared.code, reason: prepared.reason };
  }
  phase('registry');
  const registry = createRackMaterialBoundaries(project, prepared);
  const zero = { pinionAngleDeltaRad: 0, rackDisplacementMm: 0 };
  phase('initial-query');
  const start = queryRackMaterialContacts(project, registry, zero, 0.5);
  const initialBodies = prepared.evaluateBodies!(zero);
  const baseR = new THREE.Quaternion(...prepared.baseRotationWorld);
  const baseP = new THREE.Vector3(...prepared.basePositionWorldMm);
  const h = 1e-6;
  phase('jacobian');
  let jacobianError = 0;
  const rows = start.contacts.filter(
    (r: any) =>
      (r.partA === prepared.contactSource!.pinionPartId && r.partB === prepared.contactSource!.rackPartId) ||
      (r.partB === prepared.contactSource!.pinionPartId && r.partA === prepared.contactSource!.rackPartId),
  );
  const pointAt = (p: any, s: any) => {
    const bodies = prepared.evaluateBodies!(s);
    const body = bodies.find((b: any) => b.id === p.bodyId)!;
    const initial = initialBodies.find((b: any) => b.id === p.bodyId)!;
    return new THREE.Vector3(...p.pointInitialFrameMm)
      .sub(new THREE.Vector3(...initial.centerFrameMm))
      .applyQuaternion(new THREE.Quaternion(...body.rotationDeltaFrame))
      .add(new THREE.Vector3(...body.centerFrameMm))
      .applyQuaternion(baseR)
      .add(baseP);
  };
  for (const row of rows.slice(0, 20)) {
    for (const [k, key] of (['pinionAngleDeltaRad', 'rackDisplacementMm'] as const).entries()) {
      const gap = (sign: number) => {
        const s = { ...zero, [key]: sign * h };
        return pointAt(row.pointB, s)
          .sub(pointAt(row.pointA, s))
          .dot(new THREE.Vector3(...row.normalWorldAtoB));
      };
      jacobianError = Math.max(
        jacobianError,
        Math.abs((gap(1) - gap(-1)) / (2 * h) - row.normalJacobian[6 + k]),
      );
    }
  }
  phase('stop-query');
  const stops: any[] = [];
  for (const sign of [-1, 1]) {
    const s = { pinionAngleDeltaRad: sign * 0.5, rackDisplacementMm: sign * 10 };
    const query = queryRackMaterialContacts(project, registry, s, 0.004);
    const contacts = query.contacts.filter(
      (c: any) => c.kind === 'actual-end-stop' && c.stopSide === (sign > 0 ? 'upper' : 'lower'),
    );
    if (!contacts.length) {
      throw new Error('Actual stop contact missing.');
    }
    const row = contacts[0];
    const system = assembleRackFloatingMass(
      prepared.evaluateBodies!(s),
      prepared.baseRotationWorld,
      Array(8).fill(0),
    );
    const v = Array(8).fill(0);
    v[7] = sign * 2;
    const solved = solveFloatingNormalContacts(system.matrix, v, [row.normalJacobian]);
    stops.push({
      side: row.stopSide,
      count: contacts.length,
      partA: row.partA,
      partB: row.partB,
      gap: row.gapMm,
      jacobian: row.normalJacobian,
      solved,
      baseResponded: solved.velocity.slice(0, 6).some((v: number) => Math.abs(v) > 1e-10),
    });
  }
  phase('stationary-interval');
  const stationary = certifyRackMaterialInterval(project, registry, zero, zero);
  phase('safe-interval');
  const safe = certifyRackMaterialInterval(project, registry, zero, {
    pinionAngleDeltaRad: 0.0005,
    rackDisplacementMm: 0.0099,
  });
  phase('wrong-phase-interval');
  const wrongPhase = certifyRackMaterialInterval(project, registry, zero, {
    pinionAngleDeltaRad: 0.05,
    rackDisplacementMm: 0,
  });
  phase('outside');
  const outside = certifyRackMaterialInterval(project, registry, zero, {
    pinionAngleDeltaRad: 0,
    rackDisplacementMm: 10.001,
  });
  const cancelled = certifyRackMaterialInterval(project, registry, zero, zero, { cancelled: () => true });
  const trialState = { pinionAngleDeltaRad: 0.5, rackDisplacementMm: 10.001 };
  const trial = prepared.evaluateTrialBodies!(trialState);
  const trialRows = queryRackTrialMaterialContacts(project, registry, trialState, 0.004).contacts.filter(
    (c: any) => c.kind === 'actual-end-stop' && c.stopSide === 'upper',
  );
  const trialMass = assembleRackFloatingMass(trial.bodies, prepared.baseRotationWorld, Array(8).fill(0));
  let acceptedTrialRejected = false;
  try {
    prepared.evaluateBodies!(trialState);
  } catch {
    acceptedTrialRejected = true;
  }
  let copiedRejected = false;
  let fakeSourceRejected = false;
  let staleRejected = false;
  try {
    queryRackMaterialContacts(project, { ...registry }, zero, 0.003);
  } catch {
    copiedRejected = true;
  }
  try {
    createRackMaterialBoundaries(project, { ...prepared });
  } catch {
    fakeSourceRejected = true;
  }
  const changed = structuredClone(project);
  changed.parts[0].outline[0][0] += 0.01;
  try {
    queryRackMaterialContacts(changed, registry, zero, 0.003);
  } catch {
    staleRejected = true;
  }
  const sample = sampleRackMaterialParts(project, registry, {
    pinionAngleDeltaRad: 0.1,
    rackDisplacementMm: 2,
  });
  sample[0].outline[0][0] += 100;
  const resample = sampleRackMaterialParts(project, registry, {
    pinionAngleDeltaRad: 0.1,
    rackDisplacementMm: 2,
  });
  phase('done');
  return {
    status: 'ready',
    physicalPassed: registry.physicalPassed,
    partCount: project.parts.length,
    sourcePartIds: registry.sourcePartIds,
    units: registry.coordinateUnits,
    toothContactCount: rows.length,
    jacobianError,
    initialOverlap: start.overlap,
    stops,
    stationary,
    safe,
    wrongPhase,
    outside,
    cancelled,
    copiedRejected,
    fakeSourceRejected,
    staleRejected,
    trial: {
      physicalPassed: trial.physicalPassed,
      withinDeclaredTravel: trial.withinDeclaredTravel,
      dimension: trialMass.matrix.length,
      negativeGap: trialRows[0]?.gapMm,
      acceptedTrialRejected,
    },
    snapshotIsolated: sample[0].outline[0][0] !== resample[0].outline[0][0],
    sourceUnchanged: JSON.stringify(project) === before,
  };
}
