/** Only transient task control may bypass the serial editing/acknowledgement
 * lane. Keep the native Bridge's explicit allowlist in sync; no suffix rules. */
export const IMMEDIATE_CONTROL_TOOLS = Object.freeze([
  'kap_export_video_status',
  'kap_export_video_cancel',
  'kap_production_preflight_status',
  'kap_production_preflight_cancel',
  'kap_export_production_status',
  'kap_export_production_cancel',
  'kap_mechanism_check_status',
  'kap_mechanism_check_cancel',
  'kap_mechanism_physics_status',
  'kap_mechanism_physics_cancel',
  'kap_mechanism_playback_status',
  'kap_mechanism_playback_pause',
  'kap_mechanism_playback_reset',
]);
const controls = new Set<string>(IMMEDIATE_CONTROL_TOOLS);
export const isImmediateControlTool = (name: string) => controls.has(name);
