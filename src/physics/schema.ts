export const physicsProperties = {
  durationSec: { type: 'number', minimum: 0.5, maximum: 10, description: '重力模拟时长（秒）。' },
  displacementThresholdMm: {
    type: 'number',
    minimum: 0.1,
    maximum: 100,
    description: '全程任一纸片外轮廓点相对设计位置的最大位移阈值，mm。',
  },
  dropThresholdMm: {
    type: 'number',
    minimum: 0.1,
    maximum: 100,
    description: '全程最大向下掉落距离阈值，mm。',
  },
  rotationThresholdDeg: {
    type: 'number',
    minimum: 1,
    maximum: 180,
    description: '全程相对设计姿态的转动阈值，度。',
  },
  groundYmm: {
    type: 'number',
    minimum: -100000,
    maximum: 100000,
    description: '支承地面Y高度，mm；不会自动把悬空物体视为有支撑。',
  },
  friction: { type: 'number', minimum: 0, maximum: 2, description: '纸片与地面的接触摩擦系数。' },
  densityKgM3: {
    type: 'number',
    minimum: 50,
    maximum: 3000,
    description: '用于按真实体积计算刚体质量的统一密度，kg/m³。',
  },
  mechanismLoadMode: {
    type: 'string',
    enum: ['duration', 'full-cycle'],
    description: '机构受载范围：duration 按设定时长（默认），full-cycle 正反完整输入周期。',
  },
  mechanismDurationSec: {
    type: 'number',
    exclusiveMinimum: 0,
    description: '按时长模式每个方向的模拟秒数，默认 1 秒，无上限；不是计算超时。',
  },
};
export const physicsSettingsSchema = {
  type: 'object',
  additionalProperties: false,
  properties: physicsProperties,
  required: Object.keys(physicsProperties).filter(
    (key) => key !== 'mechanismLoadMode' && key !== 'mechanismDurationSec',
  ),
};
