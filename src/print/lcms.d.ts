declare module 'lcms-wasm' {
  export const TYPE_RGB_8: number;
  export const TYPE_CMYK_8: number;
  export const TYPE_GRAY_8: number;
  export const cmsInfoDescription: number;
  export const cmsFLAGS_BLACKPOINTCOMPENSATION: number;
  export function instantiate(options: { locateFile: (path: string) => string }): Promise<{
    HEAPU8: Uint8Array;
    _malloc: (size: number) => number;
    _free: (ptr: number) => void;
    _cmsOpenProfileFromMem: (ptr: number, size: number) => number;
    cmsGetProfileInfoASCII: (profile: number, info: number, lang: string, country: string) => string;
    cmsCreate_sRGBProfile: () => number;
    cmsCreateTransform: (
      src: number,
      inFormat: number,
      dst: number,
      outFormat: number,
      intent: number,
      flags: number,
    ) => number;
    cmsDoTransform: (transform: number, input: Uint8Array, size: number) => Uint8Array;
    cmsDeleteTransform: (transform: number) => void;
    cmsCloseProfile: (profile: number) => void;
  }>;
}
