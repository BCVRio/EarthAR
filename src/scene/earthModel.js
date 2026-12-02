// Loads the recovered EarthXR scene (public/assets/earth.glb) and rebuilds the
// Unity animation clips, including the tracks glTF cannot express natively
// (GameObject.active / Renderer.enabled toggles and blend-shape weights), which
// the exporter stores in the scene `extras`.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function loadEarthModel(url, onProgress) {
  const gltf = await new GLTFLoader().loadAsync(url, onProgress);
  const root = gltf.scene;
  const byUid = new Map();
  root.traverse((o) => {
    if (o.userData && o.userData.uid !== undefined) byUid.set(o.userData.uid, o);
  });
  root.traverse((o) => {
    if (o.userData?.hidden) o.visible = false;
    if (o.isMesh) {
      o.frustumCulled = false; // skinned + animated-from-zero-scale meshes have unreliable bounds
      const m = o.material;
      if (m?.userData?.shadowCatcher) o.visible = false;
      if (m && m.transparent) m.depthWrite = false;
    }
  });

  const meta = root.userData.animations || {};
  const clips = new Map();
  const base = new Map(gltf.animations.map((c) => [c.name, c]));
  for (const [name, info] of Object.entries(meta)) {
    const tracks = base.get(name)?.tracks.slice() ?? [];
    for (const e of info.extra) {
      const target = byUid.get(e.node);
      if (!target) continue;
      if (e.prop === 'visible') {
        tracks.push(new THREE.BooleanKeyframeTrack(`${target.uuid}.visible`, e.times, e.values));
      } else if (e.prop === 'morph') {
        const meshes = target.isMesh ? [target] : target.children.filter((c) => c.isMesh);
        for (const mesh of meshes) {
          tracks.push(new THREE.NumberKeyframeTrack(`${mesh.uuid}.morphTargetInfluences[${e.index}]`, e.times, e.values));
        }
      }
    }
    const clip = new THREE.AnimationClip(name, info.duration, tracks);
    clip.userData = { loop: info.loop, events: info.events };
    clips.set(name, clip);
  }
  return { root, clips, byUid, mixer: new THREE.AnimationMixer(root) };
}
