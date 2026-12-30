/** Whether this browser can draw the 3D globe. */
export function detectWebGL() {
  try {
    const context = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!context;
  } catch { return false; }
}
