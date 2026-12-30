import type { Project } from '../core/types';
import { getPhysicsSettings } from '../physics/types';
import {
  getBoardStock,
  getPartManufacturing,
  getPartStockId,
  getStockManufacturing,
} from '../manufacturing/stocks';
import { geometryDigest } from '../mechanics/generation-stamp';
import { prepareIsolatedUnifiedMechanismRuntime } from '../mechanics/unified-runtime';
import type { MechanismProductionReport, MechanismProductionRow } from '../mechanics/production-check';
import {
  groundPhysicsSourceDigest,
  hasCompleteGroundPhysicsInterval,
} from '../mechanics/ground-physics-coverage';
import { boardMechanismDocumentationHTML, type BoardMechanismDocumentation } from './g2-design-documents';

const format = (value: number) => Number(value.toFixed(6));
const csv = (rows: unknown[][]) =>
  '\ufeff' +
  rows
    .map((row) => row.map((value) => '"' + String(value ?? '').replaceAll('"', '""') + '"').join(','))
    .join('\r\n');

/** A read-only document projection of existing evidence, never a new physical
 * certificate. Completing the declared INPUT travel is not an observed return
 * of every independent body to its original material pose. */
export function summarizeMechanismLoadedEvidence(row: MechanismProductionRow | undefined) {
  const report = row?.physics;
  const requestedStatus = row?.physicsStatus ?? report?.status ?? 'skipped';
  let status = report
    ? requestedStatus === 'passed'
      ? report.status
      : requestedStatus
    : requestedStatus === 'passed'
      ? 'incomplete'
      : requestedStatus;
  if (
    status === 'passed' &&
    (!report?.directions.length ||
      report.directions.some(({ physical: p }) => !hasCompleteGroundPhysicsInterval(p)))
  ) {
    status = 'incomplete';
  }
  return {
    reportAvailable: Boolean(report),
    status,
    reportedStatus: report?.status ?? null,
    reportedStageStatus: row?.physicsStatus ?? null,
    reason: row?.physicsReason ?? report?.reason ?? (report ? null : '没有实际受载报告'),
    requiredInputTurns: row?.requiredInputTurns ?? null,
    source: report
      ? {
          projectId: report.projectId,
          revision: report.revision,
          mechanismId: report.mechanismId,
          sourceDigest: report.sourceDigest,
          sourcePartIds: [...report.sourcePartIds],
        }
      : null,
    freeWorldFrameSupport: report?.freeWorldFrameSupport ?? 'not-validated',
    materialStrength: report?.materialStrength ?? 'not-validated',
    actualPoseCycleCertified: false as const,
    scope:
      '以下仅转录实际受载报告。输入达到声明圈数、理想姿态周期或驱动周期，均不表示受载后每个独立轴与每片材料实际复位；实际整机姿态闭环未单独核验。',
    directions:
      report?.directions.map(({ direction, physical: p }) => ({
        direction,
        status: p.status,
        problem: p.problem ? structuredClone(p.problem) : null,
        projectId: p.projectId,
        sourceRevision: p.revision,
        mechanismId: p.mechanismId,
        sourcePartIds: [...p.sourcePartIds],
        conditions: structuredClone(p.conditions),
        requestedSeconds: p.requestedSeconds,
        simulatedSeconds: p.simulatedSeconds,
        steps: p.steps,
        requiredInputTurns: p.requiredInputTurns,
        actualInputTurns: p.inputTurns,
        completeRequestedInterval: hasCompleteGroundPhysicsInterval(p),
        finalPose: structuredClone(p.finalPose),
        finalVelocity: [...p.velocity],
        coverage: {
          groundIntervals: p.groundCertifiedIntervals,
          materialIntervals: p.materialCertifiedIntervals,
          singleStepEnergyIntervals: p.singleStepEnergyCertifiedIntervals,
          actualTrajectoryWorkIntervals: p.trajectoryWorkCertifiedIntervals,
          acceptedToothImpulseTicks: p.acceptedToothImpulseTicks,
          pinClosure: p.pinClosure ? structuredClone(p.pinClosure) : null,
        },
        frameMotion: {
          maximumDisplacementMm: p.maximumBaseDisplacementMm,
          maximumDropMm: p.maximumBaseDropMm,
          maximumRotationRad: p.maximumBaseRotationRad,
        },
        actualWork: {
          motorKgMm2PerSec2: p.trajectoryMotorWorkKgMm2PerSec2,
          gravityKgMm2PerSec2: p.trajectoryGravityWorkKgMm2PerSec2,
          relativeEnergyResidual: p.relativeTrajectoryEnergyResidual,
          maximumSingleStepWorkResidualRatio: p.maximumSingleStepWorkResidualRatio,
          maximumSingleStepRepairGainRatio: p.maximumSingleStepRepairGainRatio,
        },
        scope: p.scope,
      })) ?? [],
  };
}

/** One source for manufacturing, operations and the physical-calibration blank.
 * Reference rpm/ratios are labelled ideal values; measured columns stay blank. */
export async function mechanismProductionDocuments(project: Project, production: MechanismProductionReport) {
  if (
    production.projectId !== project.id ||
    production.revision !== project.revision ||
    production.status !== 'passed' ||
    production.sourceDigest !== (await groundPhysicsSourceDigest(project))
  ) {
    throw new Error('机构资料只能随同一源版本的完整生产检查生成');
  }
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const physics = getPhysicsSettings(project);
  const data = project.mechanics!;
  const operations: Record<string, unknown>[] = [];
  const conditions: string[] = [];
  for (const mechanism of data.mechanisms) {
    const row = production.checks.find((item) => item.mechanismId === mechanism.id);
    const loadedSimulation = summarizeMechanismLoadedEvidence(row);
    if (
      row?.physics &&
      (row.physics.projectId !== project.id ||
        row.physics.revision !== project.revision ||
        row.physics.mechanismId !== mechanism.id ||
        row.physics.sourceDigest !== production.sourceDigest ||
        row.physics.directions.some(
          ({ physical: p }) =>
            p.projectId !== project.id || p.revision !== project.revision || p.mechanismId !== mechanism.id,
        ))
    ) {
      throw new Error('实际受载资料与同一工程、机构和源版本不一致');
    }
    const runtime = await prepareIsolatedUnifiedMechanismRuntime(project, mechanism.id);
    try {
      const sample = runtime.sample(0);
      const drive = data.drives.find((d) => mechanism.driveIds.includes(d.id));
      const inputRpm = drive ? (drive.angularVelocityRadPerSec * 60) / (2 * Math.PI) : 0;
      const shafts = sample.shafts.map((shaft) => ({
        shaftId: shaft.id,
        name: data.shafts.find((s) => s.id === shaft.id)?.name ?? shaft.id,
        referenceRpm: shaft.rpm,
        ratioToInput: inputRpm ? shaft.rpm / inputRpm : null,
        angleRad: shaft.angleRad,
      }));
      operations.push({
        mechanismId: mechanism.id,
        name: mechanism.name,
        driveId: drive?.id,
        inputRpm,
        declaredInputTorqueLimitNmm: drive?.torqueLimitNmm,
        referenceModel: 'ideal-kinematics',
        shafts,
        fullPoseRepeatInputTurns: sample.fullPoseRepeatInputTurns,
        driveCycleInputTurns: sample.driveCycleInputTurns ?? null,
        inputWorkingRangeRad: sample.inputWorkingRangeRad ?? null,
        sliderCranks: sample.sliderCranks,
        rack: sample.rack,
        camFollower: sample.camFollower,
        boundaryInputs: sample.boundaryInputs ?? [],
        loadedSimulation,
      });
      conditions.push(
        `${mechanism.name}：输入参考 ${format(inputRpm)} rpm，声明输入力矩上限 ${drive?.torqueLimitNmm ?? '未设置'} N·mm；它们是软件条件，实测栏未填写。`,
      );
      conditions.push(
        ...shafts.map(
          (shaft) =>
            `${shaft.name}：理想参考 ${format(shaft.referenceRpm)} rpm，${shaft.ratioToInput === null ? '输入比值未定义' : `相对输入 ${format(shaft.ratioToInput)}（正负表示方向）`}。`,
        ),
      );
      if (sample.inputWorkingRangeRad) {
        conditions.push(
          `${mechanism.name} 的输入工作范围为 [${sample.inputWorkingRangeRad.map(format).join(', ')}] rad，实际限位不得越过。`,
        );
      } else if (sample.fullPoseRepeatInputTurns) {
        conditions.push(
          `${mechanism.name} 的理想运动学参考：完整材料姿态重复需要 ${sample.fullPoseRepeatInputTurns} 个输入圈；它不是实际受载姿态复位证书。`,
        );
      } else if (sample.driveCycleInputTurns) {
        conditions.push(
          `${mechanism.name} 的理想驱动周期为 ${sample.driveCycleInputTurns} 个输入圈；自由滚轮累计姿态不保证同时复位。`,
        );
      }
      const stateNames = {
        passed: '所列请求区间通过',
        failed: '失败',
        incomplete: '未完成',
        cancelled: '已取消',
        skipped: '未执行',
      };
      conditions.push(
        `${mechanism.name} 实际受载：${stateNames[loadedSimulation.status]}${loadedSimulation.reason ? `；${loadedSimulation.reason}` : ''}。输入圈数与实际整机姿态闭环分开记录；后者尚未单独核验。`,
      );
      if (loadedSimulation.source) {
        conditions.push(
          `实际受载源：工程 ${loadedSimulation.source.projectId}，版本 ${loadedSimulation.source.revision}，摘要 ${loadedSimulation.source.sourceDigest}。`,
        );
      }
      for (const item of loadedSimulation.directions) {
        conditions.push(
          `${item.direction === 'forward' ? '正向' : '反向'}实际记录：${stateNames[item.status === 'passed' && !item.completeRequestedInterval ? 'incomplete' : item.status]}，${format(item.simulatedSeconds)} / ${format(item.requestedSeconds)} s，输入 ${format(item.actualInputTurns)} / 要求 ${format(item.requiredInputTurns)} 圈；地面 ${item.coverage.groundIntervals}/${item.steps}、材料 ${item.coverage.materialIntervals}/${item.steps}、逐步能量 ${item.coverage.singleStepEnergyIntervals}/${item.steps}、实际位移功 ${item.coverage.actualTrajectoryWorkIntervals}/${item.steps}。源版本 ${item.sourceRevision}。`,
        );
      }
    } finally {
      runtime.dispose();
    }
  }
  conditions.push(
    `软件采用均匀密度 ${physics.densityKgM3} kg/m³、地面高度 ${physics.groundYmm} mm、地面摩擦系数 ${physics.friction}；孔轴和导轨按理想居中刚性处理。`,
    '先完成全部标示胶面固化，确认运动孔、导轨与齿面无胶，再从小角度手动检查整个正反工作范围；发生卡住、掉落或异常阻力应停止并修正实际构造。',
  );
  const stockIds = [...new Set(project.parts.map(getPartStockId))];
  const calibration = [
    ...stockIds.map((id) => {
      const stock = getStockManufacturing(project, id);
      return `${id ?? '默认板材'}：名义板厚 ${stock.materialThickness} mm，${stock.process === 'laser' ? `激光刀缝 ${stock.kerf} mm（已补偿一次）` : '模切名义轮廓'}。先试切并测量板厚、轴孔、齿侧隙和叠片累计厚度。`;
    }),
    '胶面红点是声明锚点，不是涂胶面积；只在两片实际接触区域胶合。使用所选胶水的厂商固化时间，逐处记录胶水批次、开始与完成时间；未固化前不加载。',
    '叠片轴可使用本工程已有的对应孔座作为临时同轴检查基准，逐层检查端面对齐；孔座运动面保持无胶。没有真实定位构造的轴不能靠画面看似同轴判断装好。',
    '记录孔座两端同轴度、轴偏摆、实际径向游隙、挡圈轴向间隙、齿层净距；确认挡圈限制窜动而不夹紧转动件。',
    '实物正反手摇、摩擦、所需输入力矩、木料及胶水强度与耐久必须另行记录，软件通过不代替这些实测。',
  ];
  const glueFaces = project.joints
    .filter((j) => j.type === 'glue')
    .map((j) => ({
      jointId: j.id,
      name: j.name,
      notes: j.notes,
      clearanceMm: j.clearance,
      partA: j.partA,
      codeA: parts.get(j.partA)!.code,
      faceA: [...j.anchorA] as typeof j.anchorA,
      partB: j.partB,
      codeB: parts.get(j.partB)!.code,
      faceB: [...j.anchorB] as typeof j.anchorB,
      anchorCoordinateSpace: 'part-local-mm' as const,
      scope: '声明锚点，不是涂胶面积；固化胶接按理想刚性处理，胶水强度未实测。',
    }));
  const document: BoardMechanismDocumentation = {
    projectId: project.id,
    sourceRevision: project.revision,
    partCount: project.parts.length,
    softwareScope: production.scope,
    operatingConditions: conditions,
    calibration,
    glueFaces,
  };
  const inventory = await Promise.all(
    project.parts.map(async (part) => {
      const stockId = getPartStockId(part);
      const settings = getPartManufacturing(project, part);
      return {
        partId: part.id,
        code: part.code,
        name: part.name,
        moduleId: part.moduleId,
        stockId,
        stockName: stockId === null ? '默认板材' : getBoardStock(project, stockId).name,
        materialName: settings.materialName,
        nominalStockThicknessMm: settings.materialThickness,
        process: settings.process,
        thicknessMm: part.thickness,
        geometryDigest: await geometryDigest(part),
      };
    }),
  );
  const recordRows: unknown[][] = [
    ['项目', '板材 / 机构 / 连接 ID', '名义或软件参考', '实测值', '日期 / 操作者', '判定 / 备注'],
  ];
  for (const id of stockIds) {
    const stock = getStockManufacturing(project, id);
    for (const [item, value] of [
      ['板厚', stock.materialThickness],
      ['刀缝', stock.process === 'laser' ? stock.kerf : 0],
      ['轴孔游隙', '按实际配合'],
      ['叠片累计厚度误差', '按实际层数'],
    ] as const) {
      recordRows.push([item, id ?? '默认板材', value, '', '', '尚未实测']);
    }
  }
  for (const glue of document.glueFaces) {
    recordRows.push([
      '胶接批次 / 固化',
      glue.jointId,
      `${glue.codeA} ↔ ${glue.codeB}`,
      '',
      '',
      '填写胶水型号、批次、开始 / 完成时间',
    ]);
  }
  for (const mechanism of data.mechanisms) {
    for (const item of [
      '正向完整工作域',
      '反向完整工作域',
      '回程与反向空行程',
      '输入力矩',
      '机架抗倾覆',
      '轴偏摆 / 同轴度',
      '运转耐久',
    ]) {
      recordRows.push([item, mechanism.id, '软件参考见 operating.json', '', '', '尚未实测']);
    }
  }
  if (production.sourceDigest !== (await groundPhysicsSourceDigest(project))) {
    throw new Error('生成运转资料期间源工程发生改变');
  }
  return {
    html: boardMechanismDocumentationHTML(project, document),
    data: {
      format: 'kaplugin-board-mechanism-operations',
      version: 1,
      projectId: project.id,
      sourceRevision: project.revision,
      sourceDigest: production.sourceDigest,
      physicalPrototypeEvidence: 'not-tested',
      softwareScope: production.scope,
      operations,
      inventory,
      generatedModules: data.generatedModules,
      glueFaces,
      assembly: project.steps,
    },
    calibrationCSV: csv(recordRows),
  };
}
