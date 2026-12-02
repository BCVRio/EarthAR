// World tracking for browsers without WebXR (in practice: iPhone and iPad Safari),
// using the 8th Wall engine binary. The engine owns the camera feed, which it draws
// into its own canvas behind ours, and reports a tracked camera pose every frame.
// We copy that pose onto our three.js camera and render in the same frame.
//
// The engine is closed-source and © Niantic Spatial, Inc., used under the XR Engine
// License Agreement (public/external/xr/LICENSE). See README, "iPhone world tracking".
const XR_SRC = 'external/xr/xr.js';
let loading = null;

/** Start downloading the engine early so it is ready by the time the user taps Enter AR. */
export function preloadSlam() {
  loading ??= new Promise((resolve, reject) => {
    if (window.XR8) { resolve(window.XR8); return; }
    addEventListener('xrloaded', () => resolve(window.XR8), { once: true });
    const s = document.createElement('script');
    s.src = XR_SRC; s.async = true; s.dataset.preloadChunks = 'slam';
    s.onerror = () => reject(new Error('8th Wall engine could not be loaded'));
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.feedCanvas  canvas the engine draws the camera image into
 * @param {THREE.PerspectiveCamera} o.camera camera to drive; its current pose becomes the session origin
 * @param {() => void} o.onFrame            called once per tracked frame, after the pose is applied
 * @returns {Promise<{ hitTest(x:number,y:number): {x,y,z}|null, tracking: string, stop(): void }>}
 */
export async function startSlam({ feedCanvas, camera, onFrame, allowDesktop = false, absoluteScale = false, ownsCanvas = true }) {
  const XR8 = await preloadSlam();
  const size = () => {
    const dpr = Math.min(devicePixelRatio, 1.5); // the tracker shares the GPU: do not spend it on a sharper camera image
    if (ownsCanvas) { feedCanvas.width = Math.round(innerWidth * dpr); feedCanvas.height = Math.round(innerHeight * dpr); }
  };
  size(); addEventListener('resize', size);

  return new Promise((resolve, reject) => {
    let started = false;
    const api = {
      tracking: 'UNSPECIFIED',
      /** Real-surface hit under a screen point (0–1), or null when the engine has no feature points there. */
      hitTest(x, y) {
        try { const h = XR8.XrController.hitTest(x, y, ['FEATURE_POINT'])?.[0]; return h?.position ?? null; } catch { return null; }
      },
      stop() { removeEventListener('resize', size); XR8.stop(); XR8.clearCameraPipelineModules(); },
    };
    const fail = (e) => { if (!started) { removeEventListener('resize', size); try { XR8.stop(); XR8.clearCameraPipelineModules(); } catch { /* not running */ } reject(e instanceof Error ? e : new Error(String(e))); } };

    // 'responsive' scale starts tracking instantly; units are approximately metres when
    // the phone starts at about the camera's initial height above the floor.
    XR8.XrController.configure({ disableWorldTracking: false, scale: absoluteScale ? 'absolute' : 'responsive', enableLighting: false, enableWorldPoints: false });
    XR8.addCameraPipelineModules([
      XR8.GlTextureRenderer.pipelineModule(),
      XR8.XrController.pipelineModule(),
      {
        name: 'earthar',
        onStart: () => {
          XR8.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
          started = true; resolve(api);
        },
        onUpdate: ({ processCpuResult }) => {
          const r = processCpuResult?.reality;
          if (!r) return;
          if (r.intrinsics) { camera.projectionMatrix.fromArray(r.intrinsics); camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert(); }
          if (r.rotation) camera.quaternion.set(r.rotation.x, r.rotation.y, r.rotation.z, r.rotation.w);
          if (r.position) camera.position.set(r.position.x, r.position.y, r.position.z);
          if (r.trackingStatus) api.tracking = r.trackingStatus;
          if (r.trackingReason !== undefined) api.reason = r.trackingReason;
        },
        onRender: () => onFrame(),
        onCameraStatusChange: ({ status }) => { if (status === 'failed') fail(new Error('camera or motion permission was not granted')); },
        onException: (e) => fail(e),
      },
    ]);
    try {
      XR8.run({ canvas: feedCanvas, allowedDevices: allowDesktop ? XR8.XrConfig.device().ANY : XR8.XrConfig.device().MOBILE_AND_HEADSETS });
    } catch (e) { fail(e); }
    setTimeout(() => fail(new Error('world tracking did not start in time')), 20000);
  });
}
