export const spaces = { CMYK: 4, RGB: 3, Gray: 1 } as const;
export type Space = keyof typeof spaces;
export type TransformSettings = {
  intent: 0 | 1 | 2 | 3;
  blackPointCompensation: boolean;
  blackOnly: boolean;
};
export interface PrintProfile {
  name: string;
  sha256: string;
  custom: boolean;
}
export type ProfileSelection = PrintProfile & { bytes: Uint8Array<ArrayBuffer> };
export function validateICC(bytes: Uint8Array, format: Space) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (
    bytes.length < 132 ||
    data.getUint32(0) !== bytes.length ||
    tag(36) !== 'acsp' ||
    ![2, 4].includes(bytes[8])
  ) {
    throw Error('无效或不完整的 ICC v2/v4 文件。');
  }
  const space = tag(16).trim();
  if (space !== format.toUpperCase() || tag(12) !== 'prtr' || !['XYZ ', 'Lab '].includes(tag(20))) {
    throw Error('请选择 ' + format + ' 印刷输出配置，当前文件为 ' + space + ' / ' + tag(12) + '。');
  }
  const count = data.getUint32(128);
  if (!count || count > (bytes.length - 132) / 12) {
    throw Error('ICC 标签表不完整。');
  }
  for (let n = 0; n < count; n++) {
    const pos = 132 + n * 12;
    const offset = data.getUint32(pos + 4);
    const size = data.getUint32(pos + 8);
    if (offset < 132 + count * 12 || offset + size > bytes.length || size < 8) {
      throw Error('ICC 标签超出文件范围。');
    }
  }
}
export function transformSettings(input: Partial<TransformSettings>): TransformSettings {
  const intent = input.intent ?? 1;
  if (![0, 1, 2, 3].includes(intent)) {
    throw Error('不支持的 ICC 渲染意图。');
  }
  return {
    intent,
    blackPointCompensation: input.blackPointCompensation !== false,
    blackOnly: input.blackOnly === true,
  };
}
