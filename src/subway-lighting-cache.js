import {
  Color, CubeCamera, HalfFloatType, LinearMipmapLinearFilter, MeshBasicMaterial, Scene,
  UnsignedByteType, WebGLCubeRenderTarget, WebGLRenderTarget,
} from 'three';

export function createSubwayLightingCache(root, reflectiveMaterials) {
  const station = new Scene();
  station.background = new Color(0x07090c);
  root.updateWorldMatrix(true, true);

  const lights = [];
  root.traverse(object => {
    if (!object.visible || object.isReflector || (!object.isMesh && !object.isLight && !object.isSprite)) return;
    const copy = object.clone(false);
    object.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
    station.add(copy);
    if (!object.isSpotLight) return;
    object.target.getWorldPosition(copy.target.position);
    station.add(copy.target);
    copy.shadow = object.shadow;
    if (object.castShadow) lights.push(object);
  });

  const scratch = new WebGLRenderTarget(1, 1);
  const noColor = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  let probe;

  return {
    prepare(renderer, camera, scene) {
      const needsProbe = !probe;
      const dirty = lights.filter(light => !light.shadow.map &&
        (needsProbe || light.userData.cachedStationShadow));
      if (!needsProbe && !dirty.length) return;

      const target = renderer.getRenderTarget();
      const shadowUpdate = renderer.shadowMap.needsUpdate;
      try {
        station.environment = scene.environment;
        station.environmentIntensity = scene.environmentIntensity;
        if (dirty.length) {
          for (const light of dirty) light.shadow.needsUpdate = true;
          renderer.shadowMap.needsUpdate = true;
          station.overrideMaterial = noColor;
          renderer.setRenderTarget(scratch);
          renderer.render(station, camera);
          station.overrideMaterial = null;
        }
        if (needsProbe) {
          probe = new WebGLCubeRenderTarget(128, {
            type: renderer.extensions.has('EXT_color_buffer_float') ? HalfFloatType : UnsignedByteType,
            generateMipmaps: true,
            minFilter: LinearMipmapLinearFilter,
          });
          const capture = new CubeCamera(0.12, 42, probe);
          capture.position.set(19, 4.6, -34);
          capture.update(renderer, station);
          for (const material of reflectiveMaterials) {
            material.envMap = probe.texture;
            material.envMapIntensity = 0.48;
            material.needsUpdate = true;
          }
        }
      } finally {
        station.overrideMaterial = null;
        renderer.setRenderTarget(target);
        renderer.shadowMap.needsUpdate = shadowUpdate;
      }
    },
  };
}
