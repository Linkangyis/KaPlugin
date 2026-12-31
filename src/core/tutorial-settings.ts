import { EditorError } from './types';

/** The saved reference never contains code or requires the plugin just to open a project. */
export const DEFAULT_TUTORIAL = 'builtin';
export type TutorialValue = string | number | boolean;
export interface TutorialSettings {
  templateId: string;
  parameters?: Record<string, TutorialValue>;
}
export interface TutorialParameter {
  id: string;
  title: string;
  type: 'text' | 'color' | 'number' | 'boolean' | 'select';
  default: TutorialValue;
  description?: string;
  min?: number;
  max?: number;
  choices?: { value: string; title: string }[];
}
const parameterID = '^[A-Za-z][A-Za-z0-9_.-]{0,80}$';
const scalar = { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] };
export const tutorialSettingsSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['templateId'],
  properties: {
    templateId: {
      type: 'string',
      pattern: '^(builtin|[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}:[A-Za-z][A-Za-z0-9_.-]{0,80})$',
      description: 'builtin 或 kap_tutorial_templates 返回的完整 ID。',
    },
    parameters: {
      type: 'object',
      propertyNames: { pattern: parameterID },
      additionalProperties: scalar,
      description: '只传所选模板声明的参数，省略项使用模板默认值。',
    },
  },
};
export const tutorialParameterSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'type', 'default'],
  properties: {
    id: { type: 'string', pattern: parameterID },
    title: { type: 'string', pattern: '\\S' },
    description: { type: 'string' },
    type: { enum: ['text', 'color', 'number', 'boolean', 'select'] },
    default: scalar,
    min: { type: 'number' },
    max: { type: 'number' },
    choices: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['value', 'title'],
        properties: { value: { type: 'string', pattern: '\\S' }, title: { type: 'string', pattern: '\\S' } },
      },
    },
  },
};
export function resolveParameters(fields: TutorialParameter[], input: Record<string, TutorialValue> = {}) {
  const invalid = (message: string): never => {
    throw new EditorError('INVALID_TUTORIAL_PARAMETERS', message);
  };
  for (const id of Object.keys(input)) {
    if (!fields.some((f) => f.id === id)) {
      invalid('模板没有参数 ' + id + '，请恢复模板默认值或核对扩展版本。');
    }
  }
  return Object.fromEntries(
    fields.map((f) => {
      const v = Object.hasOwn(input, f.id) ? input[f.id] : f.default;
      const ok =
        f.type === 'boolean'
          ? typeof v === 'boolean'
          : f.type === 'number'
            ? typeof v === 'number' &&
              Number.isFinite(v) &&
              (f.min === undefined || v >= f.min) &&
              (f.max === undefined || v <= f.max)
            : typeof v === 'string' &&
              (f.type === 'text' ||
                (f.type === 'color' && /^#[0-9a-f]{6}$/i.test(v)) ||
                (f.type === 'select' && f.choices?.some((c) => c.value === v)));
      if (!ok) {
        invalid('请检查说明书参数「' + f.title + '」的类型或取值范围。');
      }
      return [f.id, v];
    }),
  );
}
