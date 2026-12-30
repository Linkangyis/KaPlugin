declare module 'clipper-lib' {
  const ClipperLib: any;
  export default ClipperLib;
}
interface Window {
  __KAP_STARTUP__?: { step: (text: string) => void; ready: () => void; fail: (reason: string) => void };
}
