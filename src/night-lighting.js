import * as THREE from 'three';

const horizon = new THREE.Color(0x34435a);
const zenith = new THREE.Color(0x101b30);
const moonPosition = new THREE.Vector3(-15, 39, -32);
const fogBeamCount = 2;

function addSky(scene, distance) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(distance * 0.8, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      horizon: { value: horizon },
      zenith: { value: zenith },
      moonDirection: { value: moonPosition.clone().normalize() },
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
      uniform vec3 moonDirection;
      varying vec3 skyDirection;
      void main() {
        vec3 direction = normalize(skyDirection);
        float elevation = smoothstep(0.0, 0.65, direction.y);
        float facingMoon = max(dot(direction, moonDirection), 0.0);
        float halo = pow(facingMoon, 36.0) * 0.045;
        float disc = smoothstep(0.99990, 0.99997, facingMoon);
        vec3 color = mix(horizon, zenith, elevation) + vec3(0.55, 0.70, 1.0) * (halo + 1.6 * disc);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);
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
  const uniforms = {
    streetFogColor: { value: horizon },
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
          uniform vec3 beamPosition[${fogBeamCount}];
          uniform vec3 beamDirection[${fogBeamCount}];
          uniform vec3 beamColor[${fogBeamCount}];
          uniform vec2 beamCone[${fogBeamCount}];

          vec3 lampScattering(vec3 ray, float depth) {
            vec3 glow = vec3(0.0);
            for (int lamp = 0; lamp < ${fogBeamCount}; lamp++) {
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
                float range = 1.0 - smoothstep(4.0, 6.0, radius);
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
          float groundHaze = mix(0.025, 0.095, smoothstep(3.0, 18.0, fogDistance));
          float fogOpacity = 1.0 - exp(-fogDistance * (0.014 + groundHaze * heightDensity));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, streetFogColor, fogOpacity)
            + lampScattering(toSurface / fogDistance, fogDistance);
          #include <tonemapping_fragment>
        `);
    };
    material.needsUpdate = true;
  }
}

export function addNightLighting(scene, groundAt, spawn, viewDistance, streetlight) {
  streetlight.traverse(node => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.material.emissiveIntensity = 1.35;
  });
  scene.background = horizon;
  addSky(scene, viewDistance);

  const skyFill = new THREE.HemisphereLight(0xb8cced, 0x8b828d, 0.66);
  const moon = new THREE.DirectionalLight(0xb9ceff, 0.75);
  moon.position.copy(moonPosition);
  cacheShadow(moon, 2048, 3);
  Object.assign(moon.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 105 });
  moon.shadow.camera.updateProjectionMatrix();
  scene.add(skyFill, moon);

  // Follow the building-side shoulders. The brackets reach inward over each lane.
  const mainLamp = addLamp(scene, streetlight, groundAt(-14.2, 11.5), groundAt(-9.5, 10.5), 76);
  const farLamp = addLamp(scene, streetlight, groundAt(-4.8, -11.1), groundAt(-8.5, -11.5), 54);
  const sideLamp = addLamp(scene, streetlight, groundAt(15.9, 4.5), groundAt(11.2, 5.4), 50);
  cacheShadow(mainLamp, 1024, 2);
  mainLamp.shadow.camera.near = 0.2;
  addStreetFog(scene, spawn.y, [mainLamp, farLamp]);

  return { lamps: [mainLamp, farLamp, sideLamp], probePosition: spawn.clone().add(new THREE.Vector3(0, 1.65, 0)) };
}

export function lightWeaponScene(renderer, world, view, viewCamera, lighting, viewDistance) {
  const { lamps, probePosition } = lighting;
  const fill = new THREE.HemisphereLight(0xbcd1ed, 0x97909a, 0.78);
  const moon = new THREE.DirectionalLight(0xc0d3ff, 0.24);
  moon.position.copy(moonPosition);
  // Fill the sides that face the player even when the world lights are ahead.
  const key = new THREE.DirectionalLight(0xe0edff, 1.15);
  key.position.set(-1.5, 1.8, 2.2);
  key.target.position.set(0, -0.15, -0.55);
  viewCamera.add(key, key.target);

  const street = new THREE.DirectionalLight(0xffd3a0, 0);
  street.position.set(0, 5, 0);
  view.add(fill, moon, street, street.target);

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
