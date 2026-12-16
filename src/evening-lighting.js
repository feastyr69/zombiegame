import * as THREE from 'three';

const horizon = new THREE.Color(0x776c77);
const zenith = new THREE.Color(0x383c52);
const afterglow = new THREE.Color(0xbe8568);
const fogColor = new THREE.Color(0x646b7a);
const duskPosition = new THREE.Vector3(-21, 24, -66);

function addSky(scene, distance) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(distance * 0.8, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: horizon },
      zenith: { value: zenith },
      afterglow: { value: afterglow },
      duskDirection: { value: new THREE.Vector2(duskPosition.x, duskPosition.z).normalize() },
    },
    vertexShader: `
      varying vec3 skyDirection;
      void main() {
        skyDirection = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 horizon;
      uniform vec3 zenith;
      uniform vec3 afterglow;
      uniform vec2 duskDirection;
      varying vec3 skyDirection;
      float hash(vec2 cell) {
        return fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
      }

      float cloudNoise(vec2 point) {
        vec2 cell = floor(point);
        vec2 edge = smoothstep(vec2(0.0), vec2(1.0), fract(point));
        return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), edge.x),
          mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0)), edge.x), edge.y);
      }

      void main() {
        vec3 direction = normalize(skyDirection);
        float elevation = smoothstep(0.0, 0.55, direction.y);
        float facingDusk = max(dot(direction.xz, duskDirection), 0.0);
        float glow = pow(facingDusk, 3.0) * (1.0 - smoothstep(0.0, 0.32, abs(direction.y)));
        vec3 color = mix(mix(horizon, zenith, elevation), afterglow, glow * 0.78);

        vec2 bands = vec2(dot(direction.xz, vec2(1.8, 1.2)), direction.y * 13.0);
        float clouds = cloudNoise(bands) * 0.7 + cloudNoise(2.3 * bands + 4.0) * 0.3;
        float cloudCover = smoothstep(0.39, 0.77, clouds) * smoothstep(0.005, 0.14, direction.y);
        color = mix(color, zenith * 0.72, 0.48 * cloudCover);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);
  return sky;
}

function cacheShadow(light, resolution, radius) {
  light.castShadow = true;
  light.shadow.mapSize.setScalar(resolution);
  light.shadow.autoUpdate = false;
  light.shadow.needsUpdate = true;
  light.shadow.bias = -0.0002;
  light.shadow.normalBias = 0.02;
  light.shadow.radius = radius;
}

function fitDuskShadow(scene, light, playableBounds, groundBounds) {
  const { left, right, back, front } = playableBounds;
  const playable = new THREE.Box3(
    new THREE.Vector3(left, groundBounds.min.y, back),
    new THREE.Vector3(right, groundBounds.max.y, front),
  );
  const casterBounds = [];
  scene.updateMatrixWorld(true);
  scene.traverse(mesh => {
    if (!mesh.isMesh || !mesh.castShadow) return;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    if (box.isEmpty()) return;
    casterBounds.push(box);
    if (box.min.x <= right && box.max.x >= left && box.min.z <= front && box.max.z >= back) {
      playable.max.y = Math.max(playable.max.y, box.max.y);
    }
  });

  light.shadow.updateMatrices(light);
  const camera = light.shadow.camera;
  const receivers = playable.applyMatrix4(camera.matrixWorldInverse).expandByScalar(1.25);
  let nearestCaster = receivers.max.z;
  for (const box of casterBounds) {
    box.applyMatrix4(camera.matrixWorldInverse);
    if (box.min.x <= receivers.max.x && box.max.x >= receivers.min.x &&
        box.min.y <= receivers.max.y && box.max.y >= receivers.min.y) {
      // Include off-street geometry upstream of the visible shadow footprint.
      nearestCaster = Math.max(nearestCaster, box.max.z + 1.25);
    }
  }
  Object.assign(camera, {
    left: receivers.min.x, right: receivers.max.x,
    bottom: receivers.min.y, top: receivers.max.y,
    near: Math.max(0.1, -nearestCaster), far: -receivers.min.z,
  });
  camera.updateProjectionMatrix();
}

function addLamp(scene, model, foot, aim, intensity) {
  const bounds = new THREE.Box3().setFromObject(model, true);
  const scale = 4.6 / (bounds.max.y - bounds.min.y);
  const fixture = new THREE.Group();
  fixture.position.copy(foot);
  // The arm extends along local +X. Point it from the pole toward the roadway.
  fixture.rotation.y = Math.atan2(foot.z - aim.z, aim.x - foot.x);
  fixture.scale.setScalar(scale);
  const housing = new THREE.Group();
  housing.position.y = -bounds.min.y;
  housing.add(model.clone(true));
  fixture.add(housing);
  scene.add(fixture);

  const color = 0xffd3a0;
  const light = new THREE.SpotLight(color, intensity, 12, 0.67, 0.72, 2);
  // Center of the authored emissive patch, with a small offset below the lens.
  light.position.copy(housing.localToWorld(new THREE.Vector3(3.815, 8.68, 0)));
  light.target.position.copy(aim);
  scene.add(light, light.target);
  return light;
}

function addStreetFog(scene, groundHeight, lamps) {
  const beamCount = lamps.length;
  const uniforms = {
    streetFogColor: { value: fogColor },
    streetGround: { value: groundHeight },
    beamPosition: { value: lamps.map(light => light.position) },
    beamDirection: { value: lamps.map(light => light.target.position.clone().sub(light.position).normalize()) },
    beamColor: { value: lamps.map(light => light.color.clone().multiplyScalar(light.intensity / 95)) },
    beamCone: { value: lamps.map(light => new THREE.Vector2(
      Math.cos(light.angle), Math.cos(light.angle * (1 - light.penumbra)),
    )) },
  };
  const materials = new Set();
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    for (const material of [].concat(mesh.material)) {
      if (material.isMeshStandardMaterial) materials.add(material);
    }
  });
  for (const material of materials) {
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 streetWorldPosition;')
        .replace('#include <project_vertex>', `
          #include <project_vertex>
          streetWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `
          #include <common>
          varying vec3 streetWorldPosition;
          uniform vec3 streetFogColor;
          uniform float streetGround;
          uniform vec3 beamPosition[${beamCount}];
          uniform vec3 beamDirection[${beamCount}];
          uniform vec3 beamColor[${beamCount}];
          uniform vec2 beamCone[${beamCount}];

          vec3 lampScattering(vec3 ray, float depth) {
            vec3 glow = vec3(0.0);
            for (int lamp = 0; lamp < ${beamCount}; lamp++) {
              // Limit samples to the area below the fixture and stop at the visible surface.
              vec3 center = beamPosition[lamp] + beamDirection[lamp] * 2.6;
              vec3 offset = cameraPosition - center;
              float along = dot(offset, ray);
              float hit = along * along - dot(offset, offset) + 20.25;
              if (hit <= 0.0) continue;
              float span = sqrt(hit);
              float entry = max(0.0, -along - span);
              float exit = min(depth, -along + span);
              if (exit <= entry) continue;
              float stepLength = (exit - entry) / 6.0;
              float scatter = 0.0;
              for (int stepIndex = 0; stepIndex < 6; stepIndex++) {
                float t = entry + (float(stepIndex) + 0.5) * stepLength;
                vec3 samplePosition = cameraPosition + ray * t;
                vec3 fromLight = samplePosition - beamPosition[lamp];
                float radius = max(length(fromLight), 0.001);
                float angle = dot(fromLight / radius, beamDirection[lamp]);
                float cone = smoothstep(beamCone[lamp].x, beamCone[lamp].y, angle);
                float range = smoothstep(0.15, 0.65, radius) * (1.0 - smoothstep(4.0, 6.0, radius));
                float haze = exp(-max(samplePosition.y - streetGround, 0.0) * 0.18);
                scatter += cone * range * haze * exp(-0.035 * t) / (1.0 + 0.42 * radius * radius);
              }
              glow += beamColor[lamp] * scatter * stepLength * 0.072;
            }
            return glow;
          }
        `)
        .replace('#include <tonemapping_fragment>', `
          vec3 toSurface = streetWorldPosition - cameraPosition;
          float fogDistance = max(length(toSurface), 0.001);
          float cameraHeight = max(cameraPosition.y - streetGround, 0.0);
          float surfaceHeight = max(streetWorldPosition.y - streetGround, 0.0);
          float lowHeight = min(cameraHeight, surfaceHeight);
          float heightDelta = abs(cameraHeight - surfaceHeight) * 0.37;
          float heightDensity = exp(-0.37 * lowHeight)
            * (1.0 - exp(-max(heightDelta, 0.001))) / max(heightDelta, 0.001);
          float groundHaze = mix(0.021, 0.104, smoothstep(4.0, 18.0, fogDistance));
          float fogOpacity = 1.0 - exp(-fogDistance * (0.014 + groundHaze * heightDensity));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, streetFogColor, fogOpacity)
            + lampScattering(toSurface / fogDistance, fogDistance);
          #include <tonemapping_fragment>
        `);
    };
    material.needsUpdate = true;
  }
}

export function addEveningLighting(scene, groundAt, spawn, viewDistance, streetlight, playableBounds, groundBounds) {
  streetlight.traverse(node => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.material.emissiveIntensity = 1.35;
  });
  scene.background = fogColor;
  const sky = addSky(scene, viewDistance);

  const skyFill = new THREE.HemisphereLight(0xb2c7e6, 0x8a8696, 0.82);
  const dusk = new THREE.DirectionalLight(0xffc399, 1.18);
  dusk.position.copy(duskPosition);
  cacheShadow(dusk, 2048, 3.5);
  dusk.shadow.bias = -0.0005;
  dusk.shadow.normalBias = 0.03;
  scene.add(skyFill, dusk);

  // Follow the building-side shoulders. The brackets reach inward over each lane.
  const mainLamp = addLamp(scene, streetlight, groundAt(-14.2, 11.5), groundAt(-9.5, 10.5), 76);
  const farLamp = addLamp(scene, streetlight, groundAt(-4.8, -11.1), groundAt(-8.5, -11.5), 54);
  const sideLamp = addLamp(scene, streetlight, groundAt(15.9, 4.5), groundAt(11.2, 5.4), 50);
  cacheShadow(mainLamp, 1024, 2);
  mainLamp.shadow.camera.near = 0.2;
  const lamps = [mainLamp, farLamp, sideLamp];
  fitDuskShadow(scene, dusk, playableBounds, groundBounds);
  addStreetFog(scene, spawn.y, lamps);

  return { lamps, sky, probePosition: spawn.clone().add(new THREE.Vector3(0, 1.65, 0)) };
}

export function lightWeaponScene(renderer, world, view, viewCamera, lighting, viewDistance) {
  const { lamps, probePosition } = lighting;
  const fill = new THREE.HemisphereLight(0xbcd1ed, 0x97909a, 0.78);
  const dusk = new THREE.DirectionalLight(0xffc9aa, 0.31);
  dusk.position.copy(duskPosition);
  // Fill the sides that face the player even when the world lights are ahead.
  const key = new THREE.DirectionalLight(0xe0edff, 1.15);
  key.position.set(-1.5, 1.8, 2.2);
  key.target.position.set(0, -0.15, -0.55);
  viewCamera.add(key, key.target);

  const street = new THREE.DirectionalLight(0xffd3a0, 0);
  street.position.set(0, 5, 0);
  view.add(fill, dusk, street, street.target);

  if (renderer.extensions.has('EXT_color_buffer_float')) {
    const generator = new THREE.PMREMGenerator(renderer);
    try {
      const probe = generator.fromScene(world, 0, 0.05, viewDistance, { position: probePosition, size: 128 });
      view.environment = probe.texture;
      view.environmentIntensity = 0.36;
    } finally {
      generator.dispose();
    }
  }

  const sources = lamps.map(light => ({
    light,
    direction: light.position.clone().sub(light.target.position).normalize(),
    outer: Math.cos(light.angle),
    inner: Math.cos(light.angle * (1 - light.penumbra)),
  }));
  const offset = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const smoothedDirection = new THREE.Vector3(0, 1, 0);

  return (eye, dt) => {
    let contribution = 0;
    direction.set(0, 0, 0);
    for (const { light, direction: axis, outer, inner } of sources) {
      offset.subVectors(light.position, eye);
      const distance = Math.max(offset.length(), 0.01);
      offset.multiplyScalar(1 / distance);
      const cone = THREE.MathUtils.smoothstep(offset.dot(axis), outer, inner);
      const range = Math.max(1 - (distance / light.distance) ** 4, 0) ** 2;
      const weight = light.intensity * cone * range / Math.max(distance ** 2, 1);
      contribution += weight;
      direction.addScaledVector(offset, weight);
    }
    const blend = 1 - Math.exp(-dt * 10);
    street.intensity = THREE.MathUtils.lerp(street.intensity, Math.min(0.32, contribution * 0.065), blend);
    if (contribution > 0) smoothedDirection.lerp(direction.normalize(), blend).normalize();
    street.target.position.copy(eye);
    street.position.copy(eye).addScaledVector(smoothedDirection, 5);
  };
}
