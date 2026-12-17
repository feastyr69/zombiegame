import * as THREE from 'three';
import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { createCityAtmosphere } from './city-atmosphere.js';

function makeSky(sunDirection, horizon) {
  const geometry = new THREE.SphereGeometry(1, 32, 16);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      sunDirection: { value: sunDirection },
      zenith: { value: new THREE.Color(0x343e55) },
      overcast: { value: new THREE.Color(0x65717d) },
      sunGlow: { value: new THREE.Color(0xa99485) },
      horizon: { value: horizon },
    },
    vertexShader: `
      varying vec3 skyDirection;
      void main() {
        skyDirection = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * 10.0, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: `
      varying vec3 skyDirection;
      uniform vec3 sunDirection;
      uniform vec3 zenith;
      uniform vec3 overcast;
      uniform vec3 sunGlow;
      uniform vec3 horizon;

      float cloudHash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float cloudNoise(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(cloudHash(cell), cloudHash(cell + vec2(1, 0)), f.x),
          mix(cloudHash(cell + vec2(0, 1)), cloudHash(cell + vec2(1, 1)), f.x), f.y);
      }

      void main() {
        vec3 direction = normalize(skyDirection);
        float altitude = max(direction.y, 0.0);
        float facingSun = max(dot(direction, sunDirection), 0.0);
        vec2 cloudUV = direction.xz * vec2(2.2, 3.6) / (altitude + 0.28);
        float clouds = 0.57 * cloudNoise(cloudUV) + 0.28 * cloudNoise(cloudUV * 2.03 + 13.0)
          + 0.15 * cloudNoise(cloudUV * 4.11 - 7.0);
        float cover = smoothstep(0.24, 0.78, clouds);
        vec3 color = mix(zenith, overcast, 0.22 + 0.7 * cover);
        color += sunGlow * pow(facingSun, 12.0) * (0.19 - 0.12 * cover);
        color = mix(horizon, color, smoothstep(0.015, 0.36, altitude));
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(geometry, material);
  sky.frustumCulled = false;
  // Draw after opaque meshes so depth testing skips covered sky pixels.
  sky.renderOrder = 1;
  return sky;
}

function fitShadow(sun, receivers, casters) {
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sun.shadow.updateMatrices(sun);
  const camera = sun.shadow.camera;
  const footprint = receivers.clone().applyMatrix4(camera.matrixWorldInverse).expandByScalar(1.5);
  let nearest = footprint.max.z;
  for (const bounds of casters) {
    const caster = bounds.clone().applyMatrix4(camera.matrixWorldInverse);
    if (caster.min.x <= footprint.max.x && caster.max.x >= footprint.min.x &&
        caster.min.y <= footprint.max.y && caster.max.y >= footprint.min.y) {
      nearest = Math.max(nearest, caster.max.z);
    }
  }
  Object.assign(camera, {
    left: footprint.min.x, right: footprint.max.x,
    top: footprint.max.y, bottom: footprint.min.y,
    near: Math.max(0.1, -nearest - 1), far: -footprint.min.z,
  });
  camera.updateProjectionMatrix();
}

export function createDaylight(renderer, scene, camera, viewLayer, closeControls, hdrAvailable) {
  const horizon = new THREE.Color(0x70828c);
  const atmosphere = createCityAtmosphere(renderer, camera, horizon);
  const settings = {
    sunElevation: 45,
    sunAzimuth: 315,
    sunIntensity: 2.6,
    hemisphereIntensity: 1.25,
    shadowBias: -0.0004,
    shadowNormalBias: 0.025,
    fogDensity: atmosphere.fogDensity.value,
    ambientOcclusion: 0.6,
    exposure: 0.5,
    lightMapIntensity: 0,
  };

  const sun = new THREE.DirectionalLight(0xfff2de, settings.sunIntensity);
  sun.layers.enable(viewLayer);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(2048, renderer.capabilities.maxTextureSize));
  sun.shadow.radius = 1;
  sun.shadow.autoUpdate = false;
  sun.shadow.bias = settings.shadowBias;
  sun.shadow.normalBias = settings.shadowNormalBias;
  const hemisphere = new THREE.HemisphereLight(0xb6cee7, 0xa89c86, settings.hemisphereIntensity);
  hemisphere.layers.enable(viewLayer);
  atmosphere.setOcclusionStrength(settings.ambientOcclusion);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = settings.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const sunDirection = new THREE.Vector3();
  const sky = makeSky(sunDirection, horizon);
  const skyScene = new THREE.Scene();
  skyScene.add(sky.clone());
  // Broad sources give the satin metal a soft highlight with shape at close range.
  for (const [position, size, color, intensity] of [
    [[-2, 3, -3], [3, 1.4], 0xffebd6, 1.8],
    [[3, 1, 2], [1.5, 3], 0xb6cee7, 1.25],
  ]) {
    const card = new THREE.Mesh(new THREE.PlaneGeometry(...size), new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
    }));
    card.position.fromArray(position);
    card.lookAt(0, 0, 0);
    skyScene.add(card);
  }
  scene.add(sky, sun, sun.target, hemisphere);

  const pmrem = hdrAvailable ? new THREE.PMREMGenerator(renderer) : null;
  const reflectiveMaterials = new Set();
  const casters = [];
  let receivers;
  let lightDistance = 100;
  let cityMaterials = [];
  let environment;
  let refreshEnvironment = true;

  function updateSun() {
    const elevation = THREE.MathUtils.degToRad(settings.sunElevation);
    const azimuth = THREE.MathUtils.degToRad(settings.sunAzimuth);
    sunDirection.set(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), Math.cos(elevation) * Math.cos(azimuth));
    sun.position.copy(sun.target.position).addScaledVector(sunDirection, lightDistance);
    if (receivers) {
      fitShadow(sun, receivers, casters);
      renderer.shadowMap.needsUpdate = true;
    }
  }
  updateSun();

  const gui = new GUI({ title: 'Lighting', width: 272 });
  gui.hide();
  const refreshSky = () => { refreshEnvironment = true; };
  const refreshShadow = () => { renderer.shadowMap.needsUpdate = true; };
  gui.add(settings, 'sunElevation', 5, 75, 0.1).name('Sun elevation').onChange(updateSun).onFinishChange(refreshSky);
  gui.add(settings, 'sunAzimuth', 0, 360, 0.1).name('Sun azimuth').onChange(updateSun).onFinishChange(refreshSky);
  gui.add(settings, 'sunIntensity', 0, 8, 0.01).name('Sun intensity').onChange(value => { sun.intensity = value; });
  gui.add(settings, 'hemisphereIntensity', 0, 1.5, 0.01).name('Hemisphere intensity')
    .onChange(value => { hemisphere.intensity = value; });
  gui.add(settings, 'shadowBias', -0.002, 0.002, 0.00001).name('Shadow bias').onChange(value => {
    sun.shadow.bias = value;
    refreshShadow();
  });
  gui.add(settings, 'shadowNormalBias', 0, 0.1, 0.001).name('Shadow normal bias').onChange(value => {
    sun.shadow.normalBias = value;
    refreshShadow();
  });
  gui.add(settings, 'fogDensity', 0, 0.08, 0.001).name('Fog density')
    .onChange(value => { atmosphere.fogDensity.value = value; });
  gui.add(settings, 'ambientOcclusion', 0, 1, 0.01).name('Ambient occlusion')
    .onChange(atmosphere.setOcclusionStrength);
  gui.add(settings, 'exposure', 0.1, 2.5, 0.01).name('Exposure').onChange(value => { renderer.toneMappingExposure = value; });
  gui.add(settings, 'lightMapIntensity', 0, 1.5, 0.01).name('Lightmap intensity').onChange(value => {
    for (const material of cityMaterials) material.lightMapIntensity = value;
  });
  gui.add({ done: closeControls }, 'done').name('Done');

  return {
    gui,
    setCity({ model, root, bounds, materials, spawn }) {
      cityMaterials = materials;
      atmosphere.setCity(spawn.y, root);
      const modelBounds = new THREE.Box3().setFromObject(model);
      receivers = new THREE.Box3(
        new THREE.Vector3(bounds.left, modelBounds.min.y, bounds.back),
        new THREE.Vector3(bounds.right, modelBounds.max.y, bounds.front),
      );
      model.traverse(mesh => {
        if (!mesh.isMesh) return;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        casters.push(mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld));
      });
      receivers.getCenter(sun.target.position);
      lightDistance = modelBounds.getSize(new THREE.Vector3()).length() + 10;
      updateSun();
    },
    setQuality(quality) {
      atmosphere.setQuality(quality.aoDivisor);
      const size = Math.min(quality.shadowSize, renderer.capabilities.maxTextureSize);
      if (sun.shadow.mapSize.x === size) return;
      sun.shadow.mapSize.setScalar(size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      refreshShadow();
    },
    prepareActor: atmosphere.prepareActor,
    sunDirection,
    markWorldShadow() { sun.shadow.needsUpdate = true; },
    renderAtmosphere: atmosphere.render,
    setWeapons(weapons) {
      for (const weapon of weapons) {
        for (const material of weapon.reflectiveMaterials) {
          reflectiveMaterials.add(material);
          material.envMap = environment?.texture ?? null;
          material.needsUpdate = true;
        }
      }
    },
    updateEnvironment() {
      if (!pmrem || !refreshEnvironment) return;
      refreshEnvironment = false;
      const next = pmrem.fromScene(skyScene, 0, 0.1, 50, { size: 128 });
      for (const material of reflectiveMaterials) {
        material.envMap = next.texture;
        material.needsUpdate = true;
      }
      environment?.dispose();
      environment = next;
    },
  };
}
