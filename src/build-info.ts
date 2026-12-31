declare const __KAP_BUILD_ID__: string;
export const APP_VERSION = '0.2.2';
export const BUILD_ID = typeof __KAP_BUILD_ID__ === 'string' ? __KAP_BUILD_ID__ : 'dev';
