import * as api from 'lcms-wasm';
import wasmURL from 'lcms-wasm/dist/lcms.wasm?url';
import { spaces, validateICC, type Space, type TransformSettings } from './color';

type CMS = Awaited<ReturnType<typeof api.instantiate>>;
let cms: CMS;
let transform = 0;
let output: Space;
let blackOnly = false;
const formats = { CMYK: api.TYPE_CMYK_8, RGB: api.TYPE_RGB_8, Gray: api.TYPE_GRAY_8 };
async function init(profile: Uint8Array, format: Space, options: TransformSettings) {
  validateICC(profile, format);
  cms = await api.instantiate({ locateFile: () => wasmURL });
  output = format;
  blackOnly = format === 'CMYK' && options.blackOnly;
  const source = cms.cmsCreate_sRGBProfile();
  // Custom press profiles can be larger than the Emscripten stack. Use heap storage.
  const ptr = cms._malloc(profile.length);
  if (!ptr) {
    throw Error('ICC 配置内存不足。');
  }
  cms.HEAPU8.set(profile, ptr);
  const target = cms._cmsOpenProfileFromMem(ptr, profile.length);
  cms._free(ptr);
  if (!source || !target) {
    throw Error('LittleCMS 无法打开该印刷配置。');
  }
  try {
    transform = cms.cmsCreateTransform(
      source,
      api.TYPE_RGB_8,
      target,
      formats[format],
      options.intent,
      options.blackPointCompensation ? api.cmsFLAGS_BLACKPOINTCOMPENSATION : 0,
    );
    if (!transform) {
      throw Error('ICC 配置不支持从 sRGB 转换。');
    }
    return cms.cmsGetProfileInfoASCII(target, api.cmsInfoDescription, 'en', 'US') || 'ICC';
  } finally {
    cms.cmsCloseProfile(source);
    cms.cmsCloseProfile(target);
  }
}
function convert(rgba: Uint8Array) {
  const count = rgba.length / 4;
  if (!transform || !Number.isSafeInteger(count)) {
    throw Error('印刷图块无效。');
  }
  const channels = spaces[output];
  const out = new Uint8Array(count * channels);
  // Strip alpha before calling LCMS. The wrapper assumes equal extra-channel counts.
  const batch = 131072;
  const input = new Uint8Array(Math.min(count, batch) * 3);
  for (let start = 0; start < count; start += batch) {
    const size = Math.min(batch, count - start);
    for (let i = 0, j = start * 4; i < size; i++, j += 4) {
      const alpha = rgba[j + 3];
      for (let c = 0; c < 3; c++) {
        input[3 * i + c] =
          alpha === 255 ? rgba[j + c] : Math.round(255 - ((255 - rgba[j + c]) * alpha) / 255);
      }
    }
    const pixels = cms.cmsDoTransform(transform, input.subarray(0, size * 3), size);
    if (pixels.length !== channels * size) {
      throw Error('ICC 转换后的通道数不符。');
    }
    if (blackOnly) {
      for (let i = 0; i < size; i++) {
        if (!(input[3 * i] | input[3 * i + 1] | input[3 * i + 2])) {
          pixels.fill(0, i * 4, i * 4 + 3);
          pixels[i * 4 + 3] = 255;
        }
      }
    }
    out.set(pixels, start * channels);
  }
  return out;
}
self.onmessage = async ({ data }) => {
  try {
    if (data.profile) {
      self.postMessage({ name: await init(data.profile, data.format, data.options) });
    } else {
      const pixels = convert(data.rgba);
      self.postMessage({ pixels }, { transfer: [pixels.buffer] });
    }
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
