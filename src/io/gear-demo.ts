import { EditorEngine } from '../core/engine';
import type { BoardBody, GeneratedBoardModule, Part, Project, Vec3 } from '../core/types';
import { worldToLocal, localToWorld } from '../core/geometry';
import { yieldForPaint } from '../render/frame-yield';

type Command = { name: string; args: Record<string, any>; as?: string };
type Reply = { id: string; outputRefs: Record<string, any> };
const AXES_X = [-80, -20, 60];
const HEIGHT = 78;

/** Real staged domain workflow, shared by UI/MCP acceptance and the built-in sample.
 * Every item is an existing Part; no mesh-only axle, bearing or invisible frame.
 * This builds the reference product, it does not silently grant production approval. */
export async function createGearMechanismDemo(
  engine: EditorEngine,
  progress: (message: string) => void = () => {},
) {
  const created = await engine.execute('kap_project_create', { name: '全板件 · 6:1 齿轮与20mm滑块' });
  const projectId: string = created.id;
  const project = (): Project => engine.getProject(projectId);
  const stage = async (label: string, commands: Command[]) => {
    progress(label);
    const result = await engine.execute('kap_edit_stage', {
      projectId,
      expectedRevision: project().revision,
      label,
      commands,
    });
    await yieldForPaint();
    const replies: Record<string, Reply> = {};
    for (const entry of result.results) {
      if (entry.as) {
        replies[entry.as] = entry;
      }
    }
    return replies;
  };
  const command = (suffix: string, args: Record<string, any>, as?: string): Command => ({
    name: `kap_${suffix}`,
    args,
    ...(as ? { as } : {}),
  });
  const ref = (name: string) => ({ $ref: name });
  const one = async (suffix: string, args: Record<string, any>, label: string): Promise<Reply> =>
    (await stage(label, [command(suffix, args, 'created')])).created;
  const part = (id: string) => project().parts.find((p) => p.id === id)!;
  const body = (id: string) => project().mechanics!.bodies.find((b) => b.id === id)!;
  const generated = (id: string): GeneratedBoardModule =>
    project().mechanics!.generatedModules.find((m) => m.id === id)!;
  const glue = (a: Part, b: Part, world: Vec3, name: string): Command =>
    command('joint_create', {
      name,
      type: 'glue',
      partA: a.id,
      partB: b.id,
      anchorA: worldToLocal(a, world),
      anchorB: worldToLocal(b, world),
      clearance: 0,
      notes: '真实材料贴合胶接；不跨孔洞或运动面，不证明胶水强度。',
    });
  const appendToBody = async (bodyId: string, partIds: string[], sourceJointIds: string[], label: string) => {
    const current = body(bodyId);
    await stage(label, [
      command('body_update', {
        bodyId,
        changes: {
          partIds: [...new Set([...current.partIds, ...partIds])],
          fixedSourceJointIds: [...new Set([...current.fixedSourceJointIds, ...sourceJointIds])],
        },
      }),
    ]);
  };

  const foundation = await stage('01 · 实际板材与底座', [
    command(
      'stock_create',
      {
        name: '桦木 3mm · 主结构',
        manufacturing: {
          process: 'laser',
          materialThickness: 3,
          sheetWidth: 420,
          sheetHeight: 297,
          kerf: 0.16,
          minBridge: 2,
          minFeature: 1,
          bleed: 0,
          printDpi: 150,
        },
      },
      'wood',
    ),
    command(
      'stock_create',
      {
        name: '桦木 1mm · 止推垫片',
        manufacturing: {
          process: 'laser',
          materialThickness: 1,
          sheetWidth: 420,
          sheetHeight: 297,
          kerf: 0.12,
          minBridge: 1,
          minFeature: 0.6,
          bleed: 0,
          printDpi: 150,
        },
      },
      'washerStock',
    ),
    command(
      'material_create',
      {
        name: '桦木外观',
        type: 'wood',
        color: '#caa36d',
        backColor: '#b78e59',
        edgeColor: '#89623a',
        roughness: 0.85,
      },
      'woodLook',
    ),
    command(
      'part_create',
      {
        name: '整套机构底板',
        shape: 'rectangle',
        width: 260,
        height: 100,
        position: [0, 1.5, 0],
        rotation: [-90, 0, 0],
        stockId: ref('wood'),
        materialId: ref('woodLook'),
      },
      'base',
    ),
    ...AXES_X.map((x, i) =>
      command(
        'board_mechanism_module_create',
        {
          name: `轴${i + 1} · 双孔座`,
          recipe: {
            type: 'bearing-support',
            stockId: ref('wood'),
            widthMm: 40,
            heightMm: 144,
            shaftLengthMm: 30,
            baseWidthMm: 40,
            baseDepthMm: 70,
            boreDiameterMm: 12.4,
            radialClearanceMm: 0.2,
            axialClearanceMm: 0.2,
          },
          position: [x, HEIGHT, 0],
          materialId: ref('woodLook'),
        },
        `seat${i}`,
      ),
    ),
  ]);
  const wood = foundation.wood.id;
  const washerStock = foundation.washerStock.id;
  const materialId = foundation.woodLook.id;
  const base = part(foundation.base.id);
  const seats = AXES_X.map((_, i) => generated(foundation[`seat${i}`].id));
  const seatBaseParts = seats.map((seat) => part(seat.referencePartId));
  const frameStage = await stage('02 · 胶接落地机架', [
    ...seatBaseParts.map((p) => glue(base, p, [p.position[0], 3, 0], `${p.name} 胶接整套底板`)),
  ]);
  void frameStage;
  const frameGlueIds = project().joints.map((j) => j.id);
  const frame = await one(
    'body_create',
    {
      name: '有实际底板的机架',
      role: 'frame',
      referencePartId: base.id,
      partIds: [base.id, ...seats.flatMap((s) => s.partIds)],
      fixedSourceJointIds: frameGlueIds,
    },
    '03 · 建立明确机架胶接体',
  );

  const axles = await stage(
    '04 · 逐层切割的三根轴',
    AXES_X.map((x, i) =>
      command(
        'board_mechanism_module_create',
        {
          name: `轴${i + 1} · 十层圆片与双挡圈`,
          recipe: { type: 'shaft-stack', stockId: wood, diameterMm: 12, discCount: 10, collarDiameterMm: 20 },
          position: [x, HEIGHT, 0],
          materialId,
          createBodies: true,
        },
        `axle${i}`,
      ),
    ),
  );
  const shaftBodies = AXES_X.map((_, i) => axles[`axle${i}`].outputRefs.bodyId as string);
  const shaftStage = await stage(
    '05 · 真实轴线与孔座转动副',
    AXES_X.flatMap((x, i) => {
      const b = body(shaftBodies[i]);
      const reference = part(b.referencePartId);
      const ids = axles[`axle${i}`].outputRefs;
      const journalIds = ids.journalPartIds as string[];
      const collars = ids.collarPartIds as string[];
      const supports = foundation[`seat${i}`].outputRefs.supportPartIds as string[];
      const world: Vec3 = [x, HEIGHT, 0];
      return [
        command(
          'shaft_create',
          {
            name: `轴${i + 1}`,
            bodyId: b.id,
            axis: {
              originMm: worldToLocal(reference, world),
              axisUnit: [0, 0, 1],
              zeroDirectionUnit: [1, 0, 0],
            },
            journalPartIds: journalIds,
            collarPartIds: collars,
            corePartIds: [],
            hubPartIds: [],
            initialAngleRad: 0,
          },
          `shaft${i}`,
        ),
        command(
          'motion_joint_create',
          {
            name: `轴${i + 1} · 保留真实转动`,
            type: 'revolute',
            bodyAId: frame.id,
            bodyBId: b.id,
            anchorAmm: worldToLocal(base, world),
            anchorBmm: worldToLocal(reference, world),
            axisAUnit: [0, -1, 0],
            axisBUnit: [0, 0, 1],
            limitsRad: null,
            bearingSeats: supports.map((id) => ({
              supportPartId: id,
              holeIndex: 0,
              journalPartIds: journalIds.filter((journalId) => {
                const seat = part(id);
                const journal = part(journalId);
                return (
                  journal.position[2] + journal.thickness / 2 >
                    seat.position[2] - seat.thickness / 2 + 1e-6 &&
                  journal.position[2] - journal.thickness / 2 < seat.position[2] + seat.thickness / 2 - 1e-6
                );
              }),
              radialClearanceMm: 0.2,
            })),
            axialStops: supports.map((id, index) => ({
              direction: index ? 'negative' : 'positive',
              movingPartId: collars[index],
              supportPartId: id,
              allowanceMm: 0.2,
            })),
          },
          `bearing${i}`,
        ),
      ];
    }),
  );
  const shafts = AXES_X.map((_, i) => shaftStage[`shaft${i}`].id);
  const bearingIds = AXES_X.map((_, i) => shaftStage[`bearing${i}`].id);

  const gearSetup = [
    { key: 'input20', teeth: 20, axis: 0, z: 19.5, phase: 0 },
    { key: 'middle40', teeth: 40, axis: 1, z: 19.5, phase: Math.PI + Math.PI / 40 },
    { key: 'middle20', teeth: 20, axis: 1, z: 25.5, phase: 0 },
    { key: 'output60', teeth: 60, axis: 2, z: 25.5, phase: Math.PI + Math.PI / 60 },
  ];
  const gearStage = await stage('06 · 两级真实齿轮板与间隔环', [
    ...gearSetup.map((g) =>
      command(
        'gear_create',
        {
          name: `${g.key} · ${g.teeth}齿`,
          parameters: {
            teeth: g.teeth,
            moduleMm: 2,
            pressureAngleDeg: 20,
            backlashMm: 0.12,
            boreDiameterMm: 12.4,
          },
          stockId: wood,
          materialId,
          shaftId: shafts[g.axis],
          phaseRad: g.phase,
          position: [AXES_X[g.axis], HEIGHT, g.z],
          rotation: [0, 0, (g.phase * 180) / Math.PI],
        },
        g.key,
      ),
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '中间轴 · 两齿层间隔',
        recipe: {
          type: 'ring',
          purpose: 'hub',
          stockId: wood,
          outerDiameterMm: 20,
          boreDiameterMm: 12.4,
          discCount: 1,
        },
        position: [AXES_X[1], HEIGHT, 22.5],
        materialId,
      },
      'middleSpacer',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '输出轴 · 齿层前轮毂',
        recipe: {
          type: 'ring',
          purpose: 'hub',
          stockId: wood,
          outerDiameterMm: 20,
          boreDiameterMm: 12.4,
          discCount: 2,
        },
        position: [AXES_X[2], HEIGHT, 21],
        materialId,
      },
      'outputSpacer',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '输出轴 · 曲柄前间隔',
        recipe: {
          type: 'ring',
          purpose: 'hub',
          stockId: wood,
          outerDiameterMm: 20,
          boreDiameterMm: 12.4,
          discCount: 1,
        },
        position: [AXES_X[2], HEIGHT, 28.5],
        materialId,
      },
      'crankSpacer',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '输出曲柄 · 半径10mm',
        recipe: { type: 'crank', stockId: wood, radiusMm: 10 },
        position: [AXES_X[2], HEIGHT, 31.5],
        materialId,
      },
      'crank',
    ),
  ]);
  const gearParts = Object.fromEntries(
    gearSetup.map((g) => [g.key, part(gearStage[g.key].outputRefs.partId)]),
  );
  const moduleParts = (reply: Reply) => generated(reply.id).partIds.map(part);
  const middleSpacer = moduleParts(gearStage.middleSpacer);
  const outputSpacer = moduleParts(gearStage.outputSpacer);
  const crankSpacer = moduleParts(gearStage.crankSpacer);
  const crank = moduleParts(gearStage.crank)[0];
  const caps = AXES_X.map((_, i) => part((axles[`axle${i}`].outputRefs.collarPartIds as string[])[1]));
  const faceConnection = (a: Part, b: Part, name: string) =>
    glue(a, b, localToWorld(b, [8, 0, -b.thickness / 2]), name);
  const connections = [
    faceConnection(caps[0], gearParts.input20, '输入轮环面胶接端轮毂'),
    faceConnection(caps[1], gearParts.middle40, '中间40齿轮胶接端轮毂'),
    faceConnection(gearParts.middle40, middleSpacer[0], '中间齿层间隔环面'),
    faceConnection(middleSpacer[0], gearParts.middle20, '同轴20齿轮胶接间隔'),
    faceConnection(caps[2], outputSpacer[0], '输出轴前轮毂'),
    faceConnection(outputSpacer.at(-1)!, gearParts.output60, '输出60齿轮胶接轮毂'),
    faceConnection(gearParts.output60, crankSpacer[0], '输出曲柄间隔环'),
    glue(crankSpacer[0], crank, localToWorld(crank, [5, 5, -crank.thickness / 2]), '实心曲柄胶接轮毂环面'),
  ];
  const fixed = await stage(
    '07 · 明确齿轮与曲柄固接',
    connections.map((c, i) => ({ ...c, as: `bond${i}` })),
  );
  const bonds = connections.map((_, i) => fixed[`bond${i}`].id);
  const currentBodies = shaftBodies.map(body);
  await stage('08 · 组合传动刚体', [
    command('body_update', {
      bodyId: shaftBodies[0],
      changes: { fixedSourceJointIds: [...currentBodies[0].fixedSourceJointIds, bonds[0]] },
    }),
    command('body_update', {
      bodyId: shaftBodies[1],
      changes: {
        partIds: [...currentBodies[1].partIds, ...middleSpacer.map((p) => p.id)],
        fixedSourceJointIds: [
          ...currentBodies[1].fixedSourceJointIds,
          bonds[1],
          bonds[2],
          bonds[3],
          ...generated(gearStage.middleSpacer.id).sourceJointIds,
        ],
      },
    }),
    command('body_update', {
      bodyId: shaftBodies[2],
      changes: {
        partIds: [
          ...currentBodies[2].partIds,
          ...outputSpacer.map((p) => p.id),
          ...crankSpacer.map((p) => p.id),
          crank.id,
        ],
        fixedSourceJointIds: [
          ...currentBodies[2].fixedSourceJointIds,
          bonds[4],
          bonds[5],
          bonds[6],
          bonds[7],
          ...generated(gearStage.outputSpacer.id).sourceJointIds,
        ],
      },
    }),
  ]);
  const transmission = await stage('09 · 两级啮合与有限输入', [
    command(
      'gear_mesh_create',
      { name: '第一级 20→40', gearAId: gearStage.input20.id, gearBId: gearStage.middle40.id },
      'mesh1',
    ),
    command(
      'gear_mesh_create',
      { name: '第二级 同轴20→60', gearAId: gearStage.middle20.id, gearBId: gearStage.output60.id },
      'mesh2',
    ),
    command(
      'drive_create',
      {
        name: '手摇输入 · 60rpm参考',
        shaftId: shafts[0],
        jointId: bearingIds[0],
        angularVelocityRadPerSec: 2 * Math.PI,
        torqueLimitNmm: 2,
      },
      'drive',
    ),
  ]);

  const pinPreview = await engine.execute('kap_board_mechanism_module_preview', {
    projectId,
    recipe: { type: 'square-pin', stockId: wood },
  });
  const pinBoreDiameterMm = pinPreview.metrics.circularJournalDiameterMm + 0.4;
  const output = await stage('10 · 真实滑轨、连杆与双销', [
    command(
      'board_mechanism_module_create',
      {
        name: '20mm全板件滑轨',
        recipe: {
          type: 'slider-guide',
          stockId: wood,
          travelMm: 20,
          sliderWidthMm: 16,
          initialPositionMm: 10,
        },
        position: [100, HEIGHT, 39],
        materialId,
        createBodies: true,
      },
      'guide',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '40mm双孔连杆',
        recipe: { type: 'connecting-rod', stockId: wood, pinDistanceMm: 40 },
        position: [70, HEIGHT, 48],
        materialId,
        createBodies: true,
      },
      'rod',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '曲柄销 · 方芯与圆套',
        recipe: { type: 'square-pin', stockId: wood, discCount: 6 },
        position: [70, HEIGHT, 45],
        materialId,
      },
      'crankPin',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '滑块销 · 方芯与圆套',
        recipe: { type: 'square-pin', stockId: wood, discCount: 3 },
        position: [110, HEIGHT, 48],
        materialId,
      },
      'sliderPin',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '曲柄销下止推叠片',
        recipe: {
          type: 'ring',
          purpose: 'washer',
          stockId: washerStock,
          outerDiameterMm: 12,
          boreDiameterMm: pinBoreDiameterMm,
          discCount: 10,
        },
        position: [70, HEIGHT, 41],
        materialId,
      },
      'crankLower',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '曲柄销上止推叠片',
        recipe: {
          type: 'ring',
          purpose: 'washer',
          stockId: washerStock,
          outerDiameterMm: 12,
          boreDiameterMm: pinBoreDiameterMm,
          discCount: 4,
        },
        position: [70, HEIGHT, 52],
        materialId,
      },
      'crankUpper',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '滑块销下止推叠片',
        recipe: {
          type: 'ring',
          purpose: 'washer',
          stockId: washerStock,
          outerDiameterMm: 12,
          boreDiameterMm: pinBoreDiameterMm,
          discCount: 2,
        },
        position: [110, HEIGHT, 44.5],
        materialId,
      },
      'sliderLower',
    ),
    command(
      'board_mechanism_module_create',
      {
        name: '滑块销上止推叠片',
        recipe: {
          type: 'ring',
          purpose: 'washer',
          stockId: washerStock,
          outerDiameterMm: 12,
          boreDiameterMm: pinBoreDiameterMm,
          discCount: 2,
        },
        position: [110, HEIGHT, 51.5],
        materialId,
      },
      'sliderUpper',
    ),
    command(
      'part_create',
      {
        name: '滑轨承托板',
        shape: 'rectangle',
        width: 76,
        height: 35.2,
        stockId: wood,
        materialId,
        position: [100, 7.5, 32.4],
        rotation: [-90, 0, 0],
      },
      'shelf',
    ),
    ...[92, 116].map((x, i) =>
      command(
        'part_create',
        {
          name: `滑轨承托立板${i + 1}`,
          shape: 'rectangle',
          width: 12,
          height: 56.3,
          stockId: wood,
          materialId,
          position: [x, 37.15, 36],
          rotation: [0, 0, 0],
        },
        `post${i}`,
      ),
    ),
  ]);

  // Construction of the output linkage continues from actual material interfaces.
  // Keep this sample visibly staged if a subsequent domain check rejects a joint.
  const guideModule = generated(output.guide.id);
  const crankPin = generated(output.crankPin.id);
  const sliderPin = generated(output.sliderPin.id);
  const guideFrame = body(output.guide.outputRefs.frameBodyId);
  const sliderBody = body(output.guide.outputRefs.sliderBodyId);
  const rodBody = body(output.rod.outputRefs.bodyId);
  const guideBase = part(guideModule.referencePartId);
  const shelf = part(output.shelf.id);
  const posts = [part(output.post0.id), part(output.post1.id)];
  const getPieces = (key: string) => moduleParts(output[key]);
  const crankLower = getPieces('crankLower');
  const crankUpper = getPieces('crankUpper');
  const sliderLower = getPieces('sliderLower');
  const sliderUpper = getPieces('sliderUpper');
  const crankCollars = (output.crankPin.outputRefs.collarPartIds as string[]).map(part);
  const sliderCollars = (output.sliderPin.outputRefs.collarPartIds as string[]).map(part);
  const slider = part((output.guide.outputRefs.movingPartIds as string[])[0]);
  const annularGlue = (a: Part, b: Part, planeZ: number, xy: [number, number], name: string) =>
    glue(a, b, [xy[0] + 4.8, xy[1], planeZ], name);
  const joinOutput = await stage(
    '11 · 真实承托和销轴胶面',
    [
      glue(seatBaseParts[2], shelf, [70, 6, 20], '承托板贴合输出轴座顶面'),
      ...posts.flatMap((p, i) => [
        glue(shelf, p, [p.position[0], 9, 36], `立板${i + 1}胶接承托板`),
        glue(p, guideBase, [p.position[0], 65.3, 36], `立板${i + 1}胶接导轨底边`),
      ]),
      annularGlue(crank, crankCollars[0], 33, [70, HEIGHT], '曲柄销固定于曲柄环面'),
      annularGlue(crankCollars[0], crankLower[0], 36, [70, HEIGHT], '曲柄下止推片贴合销挡圈'),
      annularGlue(crankUpper.at(-1)!, crankCollars[1], 54, [70, HEIGHT], '曲柄上止推片贴合销挡圈'),
      annularGlue(slider, sliderCollars[0], 40.5, [110, HEIGHT], '滑块销固定于滑块环面'),
      annularGlue(sliderCollars[0], sliderLower[0], 43.5, [110, HEIGHT], '滑块下止推片贴合销挡圈'),
      annularGlue(sliderUpper.at(-1)!, sliderCollars[1], 52.5, [110, HEIGHT], '滑块上止推片贴合销挡圈'),
    ].map((c, i) => ({ ...c, as: `bond${i}` })),
  );
  const outputBonds = Object.values(joinOutput).map((r) => r.id);
  // Unregister the temporary generated frame body before combining it with the
  // one real machine frame; Parts and all actual glue are preserved.
  await stage('12 · 组合真实承托机架', [command('body_delete', { bodyId: guideFrame.id })]);
  await appendToBody(
    frame.id,
    [...guideFrame.partIds, shelf.id, ...posts.map((p) => p.id)],
    [...guideFrame.fixedSourceJointIds, ...outputBonds.slice(0, 5)],
    '13 · 完整机架胶接体',
  );
  await appendToBody(
    shaftBodies[2],
    [...crankPin.partIds, ...crankLower.map((p) => p.id), ...crankUpper.map((p) => p.id)],
    [
      ...crankPin.sourceJointIds,
      ...generated(output.crankLower.id).sourceJointIds,
      ...generated(output.crankUpper.id).sourceJointIds,
      ...outputBonds.slice(5, 8),
    ],
    '14 · 输出曲柄销和止推片',
  );
  await appendToBody(
    sliderBody.id,
    [...sliderPin.partIds, ...sliderLower.map((p) => p.id), ...sliderUpper.map((p) => p.id)],
    [
      ...sliderPin.sourceJointIds,
      ...generated(output.sliderLower.id).sourceJointIds,
      ...generated(output.sliderUpper.id).sourceJointIds,
      ...outputBonds.slice(8, 11),
    ],
    '15 · 滑块销和止推片',
  );

  const makePivot = (
    name: string,
    carrier: BoardBody,
    pinReply: Reply,
    holeIndex: number,
    stops: [Part, Part],
    allowance: number,
  ) => {
    const world: Vec3 = [holeIndex ? 110 : 70, HEIGHT, 48];
    const rodPart = part(rodBody.referencePartId);
    const carrierRef = part(carrier.referencePartId);
    const journals = (pinReply.outputRefs.journalPartIds as string[]).filter(
      (id) =>
        part(id).position[2] + part(id).thickness / 2 > 46.5 + 1e-6 &&
        part(id).position[2] - part(id).thickness / 2 < 49.5 - 1e-6,
    );
    return command('motion_joint_create', {
      name,
      type: 'revolute',
      bodyAId: rodBody.id,
      bodyBId: carrier.id,
      anchorAmm: worldToLocal(rodPart, world),
      anchorBmm: worldToLocal(carrierRef, world),
      axisAUnit: [0, 0, 1],
      axisBUnit: [0, 0, 1],
      limitsRad: null,
      bearingSeats: [
        { supportPartId: rodPart.id, holeIndex, journalPartIds: journals, radialClearanceMm: 0.2 },
      ],
      axialStops: stops.map((stop, i) => ({
        direction: i ? 'negative' : 'positive',
        movingPartId: stop.id,
        supportPartId: rodPart.id,
        allowanceMm: allowance,
      })),
    });
  };
  const pivotCommands = [
    makePivot(
      '曲柄—连杆真实销孔',
      body(shaftBodies[2]),
      output.crankPin,
      0,
      [crankLower.at(-1)!, crankUpper[0]],
      0.5,
    ),
    makePivot(
      '滑块—连杆真实销孔',
      body(sliderBody.id),
      output.sliderPin,
      1,
      [sliderLower.at(-1)!, sliderUpper[0]],
      1,
    ),
    command('motion_joint_create', {
      name: '滑块 · 双向限位与防抬',
      type: 'prismatic',
      bodyAId: frame.id,
      bodyBId: sliderBody.id,
      anchorAmm: worldToLocal(base, slider.position),
      anchorBmm: [0, 0, 0],
      axisAUnit: [1, 0, 0],
      axisBUnit: [1, 0, 0],
      limitsMm: [-20, 0],
      guidePartIds: output.guide.outputRefs.guidePartIds,
      movingPartIds: [slider.id],
      runningClearanceMm: 0.2,
    }),
  ];
  const pivots = await stage(
    '16 · 明确可转销接与可滑导轨',
    pivotCommands.map((c, i) => ({ ...c, as: `joint${i}` })),
  );
  const linkage = await one(
    'slider_crank_create',
    {
      name: '半径10 / 连杆40 / 行程20',
      crankShaftId: shafts[2],
      rodBodyId: rodBody.id,
      sliderBodyId: sliderBody.id,
      crankPinJointId: pivots.joint0.id,
      sliderPinJointId: pivots.joint1.id,
      sliderGuideJointId: pivots.joint2.id,
      crankRadiusMm: 10,
      rodLengthMm: 40,
      offsetMm: 0,
      branch: 'positive',
    },
    '17 · 绑定实际孔距与运动方程',
  );
  const current = project();
  const mechanism = await one(
    'mechanism_create',
    {
      name: '两级6:1驱动20mm滑块',
      bodyIds: current.mechanics!.bodies.map((b) => b.id),
      shaftIds: shafts,
      gearIds: gearSetup.map((g) => gearStage[g.key].id),
      meshIds: [transmission.mesh1.id, transmission.mesh2.id],
      motionJointIds: [...bearingIds, pivots.joint0.id, pivots.joint1.id, pivots.joint2.id],
      driveIds: [transmission.drive.id],
      sliderCrankIds: [linkage.id],
      generatedModuleIds: current.mechanics!.generatedModules.map((m) => m.id),
      frameBodyIds: [frame.id],
    },
    '18 · 完整机构成员与输入输出',
  );
  const steps: Command[] = [];
  const used = new Set<string>();
  const assembly = (name: string, ids: string[], direction: Vec3, notes: string) => {
    if (!ids.length) {
      return;
    }
    for (const id of ids) {
      if (used.has(id)) {
        throw new Error('样件装配重复引用板件 ' + id);
      }
      used.add(id);
    }
    steps.push(
      command('step_create', {
        name,
        partIds: ids,
        direction,
        distance: 60,
        duration: Math.max(1.2, Math.min(4, ids.length * 0.3)),
        notes,
        cameraId: null,
      }),
    );
  };
  const front: Vec3 = [0, 0, 1];
  const top: Vec3 = [0, 1, 0];
  assembly(
    '01 · 底板与孔座底脚',
    [base.id, ...seatBaseParts.map((p) => p.id)],
    top,
    '按编号胶接底板与三个孔座底脚，先核对轴距60 / 80mm；胶水固化后继续。',
  );
  assembly(
    '02 · 双端承轴孔座',
    seats.flatMap((s) => s.partIds.filter((id) => id !== s.referencePartId)),
    top,
    '对齐每对真实孔座，保持12.4mm圆孔同轴；孔内不涂胶。',
  );
  assembly(
    '03 · 滑轨承托板',
    [shelf.id],
    top,
    '承托板贴合底脚顶面；先保留立板空位，输出60齿轮需要从正面装入。',
  );
  AXES_X.forEach((_, i) => {
    const refs = axles[`axle${i}`].outputRefs;
    assembly(
      `04.${i + 1} · 叠片轴穿过孔座`,
      refs.journalPartIds,
      front,
      '按轴向由后至前装入并胶合相邻轴圆片；严禁胶水进入承轴孔，完成后确认可自由转动。',
    );
    assembly(
      `05.${i + 1} · 后端止推挡圈`,
      [refs.collarPartIds[0]],
      [0, 0, -1],
      '从背面胶接后挡圈到叠片轴端面；与孔座保留0.2mm轴向游隙。',
    );
    assembly(
      `06.${i + 1} · 前端止推挡圈`,
      [refs.collarPartIds[1]],
      front,
      '从正面胶接前挡圈到轴端；挡圈不胶接孔座。',
    );
  });
  assembly(
    '07 · 输入20齿轮',
    [gearParts.input20.id],
    front,
    '齿轮环面胶接前轴挡圈；外轮廓为真实渐开线刀线，按设计齿相安装。',
  );
  assembly(
    '08 · 40 / 20同轴复合轮',
    [gearParts.middle40.id, ...middleSpacer.map((p) => p.id), gearParts.middle20.id],
    front,
    '40齿轮、间隔环、20齿轮逐层胶接；两轮属于同一轴，层间距不省略。',
  );
  assembly(
    '09 · 输出60齿轮与曲柄',
    [...outputSpacer.map((p) => p.id), gearParts.output60.id, ...crankSpacer.map((p) => p.id), crank.id],
    front,
    '输出轮与曲柄通过实际环面固接；曲柄销孔旁[5,5]处为有效胶面，孔洞内不能涂胶。',
  );
  assembly(
    '09B · 滑轨承托立板',
    posts.map((p) => p.id),
    top,
    '输出轮安装完成后，再把立板胶接承托板；提前安装会挡住60齿轮的正面装入路径。',
  );
  const negativeStop = output.guide.outputRefs.negativeStopPartId;
  const positiveStop = output.guide.outputRefs.positiveStopPartId;
  const guidePieces = guideModule.partIds.filter(
    (id) => id !== slider.id && id !== negativeStop && id !== positiveStop,
  );
  assembly(
    '10 · 导轨底板与防抬压条',
    guidePieces,
    front,
    '导轨底板胶接承托立板；侧壁、压条保留真实滑动游隙，不把滑块胶死。',
  );
  assembly('11 · 负向限位板', [negativeStop], [-1, 0, 0], '限位板从负方向装入并胶接轨道；正向端口暂时开放。');
  assembly(
    '12 · 从开放端装入滑块',
    [slider.id],
    [1, 0, 0],
    '滑块从正向端口沿导轨装入到初始位置+10mm；确认20mm往复行程。',
  );
  assembly(
    '13 · 封闭正向限位',
    [positiveStop],
    [1, 0, 0],
    '滑块装入后再胶接正向限位；滑块端面只接触，不胶合。',
  );
  const pinStage = (label: string, reply: Reply, collars: Part[], lower: Part[]) => {
    assembly(`${label} · 下销挡圈`, [collars[0].id], front, '挡圈环面胶接曲柄或滑块，销孔和转动面保持无胶。');
    assembly(
      `${label} · 圆轴套与方芯`,
      [...reply.outputRefs.journalPartIds, ...reply.outputRefs.corePartIds],
      front,
      '圆套与方芯均为可切板件，逐层胶接形成真实销轴；上挡圈暂不装。',
    );
    assembly(
      `${label} · 下止推垫片`,
      lower.map((p) => p.id),
      front,
      '垫片胶接到下挡圈及相邻垫片，孔内不涂胶，保留连杆轴向间隙。',
    );
  };
  pinStage('14A', output.crankPin, crankCollars, crankLower);
  pinStage('14B', output.sliderPin, sliderCollars, sliderLower);
  assembly(
    '15 · 双孔连杆套入两销',
    [rodBody.referencePartId],
    front,
    '同时对准40mm孔距；连杆保持可转，不与销或止推垫片胶合。',
  );
  assembly(
    '16 · 上止推片与挡圈',
    [
      ...crankUpper.map((p) => p.id),
      crankCollars[1].id,
      ...sliderUpper.map((p) => p.id),
      sliderCollars[1].id,
    ],
    front,
    '从正面逐片装入上止推片和上挡圈，胶合到销端，保留0.5 / 1mm连杆轴向游隙。',
  );
  if (used.size !== project().parts.length) {
    throw new Error('样件装配资料遗漏真实板件');
  }
  await stage('19 · 每片真实板件的装配与胶接顺序', steps);
  progress('全板件参考样件及装配资料已建立，等待完整周期与生产验收');
  return { projectId, mechanismId: mechanism.id, partCount: project().parts.length };
}
