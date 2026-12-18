import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { generateMagicSquareNoise, GTAOShader } from 'three/addons/shaders/GTAOShader.js';
import { generatePdSamplePointInitializer, PoissonDenoiseShader } from 'three/addons/shaders/PoissonDenoiseShader.js';

function createPass(shader, defines, uniformValues) {
  const uniforms = THREE.UniformsUtils.clone(shader.uniforms);
  for (const [key, value] of Object.entries(uniformValues)) uniforms[key].value = value;
  return new THREE.ShaderMaterial({
    defines: { ...shader.defines, ...defines, NORMAL_VECTOR_TYPE: 0 },
    uniforms,
    vertexShader: shader.vertexShader,
    // Reused buffers need a neutral value at sky pixels, and depth taps must stay inside the viewport.
    fragmentShader: shader.fragmentShader
      .replaceAll('texelFetch(tDepth, uv.xy, 0)',
        'texelFetch(tDepth, clamp(uv, ivec2(0), textureSize(tDepth, 0) - 1), 0)')
      .replaceAll('discard;', 'gl_FragColor = vec4(1.0);'),
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
}

export function createCityAtmosphere(renderer, camera, horizon) {
  const depthScene = new THREE.Scene();
  const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const depthTarget = new THREE.WebGLRenderTarget(1, 1, { depthTexture });
  const rawOcclusion = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const filteredOcclusion = rawOcclusion.clone();
  const noise = generateMagicSquareNoise();
  const screenSize = new THREE.Vector2();
  const resolution = new THREE.Vector2(1, 1);
  const cameraRange = new THREE.Vector2(camera.near, camera.far);
  const gtao = createPass(GTAOShader, { SAMPLES: 12 }, {
    tDepth: depthTexture, tNoise: noise, resolution,
    cameraNear: camera.near, cameraFar: camera.far,
    cameraProjectionMatrix: camera.projectionMatrix,
    cameraProjectionMatrixInverse: camera.projectionMatrixInverse,
    radius: 0.85, thickness: 0.65, scale: 1.2,
  });
  const denoiseSamples = 6;
  const denoise = createPass(PoissonDenoiseShader, {
    SAMPLES: denoiseSamples,
    SAMPLE_VECTORS: generatePdSamplePointInitializer(denoiseSamples, 2, 1),
  }, {
    tDepth: depthTexture, tDiffuse: rawOcclusion.texture, tNoise: noise, resolution,
    cameraProjectionMatrixInverse: camera.projectionMatrixInverse,
    radius: 3, depthPhi: 0.2, normalPhi: 6,
  });
  const quad = new FullScreenQuad(null);
  const uniforms = {
    cityGroundHeight: { value: 0 },
    cityFogColor: { value: horizon.clone() },
    cityFogDensity: { value: 0.035 },
    cityOcclusionStrength: { value: 0.55 },
    cityOcclusion: { value: filteredOcclusion.texture },
    cityDepth: { value: depthTexture },
    cityScreenSize: { value: screenSize },
    cityOcclusionSize: { value: resolution },
    cityCameraRange: { value: cameraRange },
  };
  const lastView = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4();
  let occlusionReady = false;
  let divisor = 2;
  let aoStrength = uniforms.cityOcclusionStrength.value;
  const prepared = new WeakSet();

  function resizeDepth(width, height) {
    // The city shader can bind this texture while its depth pass is disabled.
    // Drop any standalone allocation before attaching it to the resized target.
    depthTexture.dispose();
    depthTexture.image.width = width;
    depthTexture.image.height = height;
    depthTarget.setSize(width, height);
  }

  function addAtmosphere(material, { occlusion = false } = {}) {
    if (prepared.has(material)) return;
    prepared.add(material);
    const environmentSpecular = material.userData.subwayEnvironmentSpecular ?? 1;
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = `varying vec3 cityWorldPosition;\n${shader.vertexShader}`.replace(
        '#include <project_vertex>', `
          #include <project_vertex>
          cityWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `,
      );
      shader.fragmentShader = `
        #include <packing>
        varying vec3 cityWorldPosition;
        uniform float cityGroundHeight;
        uniform vec3 cityFogColor;
        uniform float cityFogDensity;
        uniform float cityOcclusionStrength;
        uniform sampler2D cityOcclusion;
        uniform highp sampler2D cityDepth;
        uniform vec2 cityScreenSize;
        uniform vec2 cityOcclusionSize;
        uniform vec2 cityCameraRange;

        float cityViewDepth(float depth) {
          return -perspectiveDepthToViewZ(depth, cityCameraRange.x, cityCameraRange.y);
        }

        float cityAmbientOcclusion() {
          // Predict the receiver's depth at each AO texel so sloping surfaces retain their samples.
          vec2 depthSlope = vec2(dFdx(gl_FragCoord.z), dFdy(gl_FragCoord.z));
          vec2 pixel = gl_FragCoord.xy / cityScreenSize * cityOcclusionSize - 0.5;
          vec2 base = floor(pixel);
          vec2 fraction = fract(pixel);
          float weightedAO = 0.0;
          float totalWeight = 0.0;
          for (int y = 0; y < 2; ++y) {
            for (int x = 0; x < 2; ++x) {
              vec2 corner = vec2(float(x), float(y));
              vec2 uv = (clamp(base + corner, vec2(0.0), cityOcclusionSize - 1.0) + 0.5) / cityOcclusionSize;
              vec2 bilinear = mix(1.0 - fraction, fraction, corner);
              vec2 offset = uv * cityScreenSize - gl_FragCoord.xy;
              float expectedDepth = cityViewDepth(gl_FragCoord.z + dot(depthSlope, offset));
              float depthError = abs(cityViewDepth(texture2D(cityDepth, uv).r) - expectedDepth);
              float tolerance = 0.05 + 0.012 * expectedDepth;
              float weight = bilinear.x * bilinear.y * (1.0 - smoothstep(0.0, tolerance, depthError));
              weightedAO += weight * texture2D(cityOcclusion, uv).r;
              totalWeight += weight;
            }
          }
          // Return to full ambient light when the low-resolution samples belong to another surface.
          return (weightedAO + max(0.08 - totalWeight, 0.0)) / max(totalWeight, 0.08);
        }

        float cityFogLayer(float worldHeight) {
          return mix(0.28, 1.0, exp(-max(worldHeight - cityGroundHeight, 0.0) / 4.0));
        }

        ${shader.fragmentShader}
      `.replace('#include <aomap_fragment>', occlusion ? `
        #include <aomap_fragment>
        if (cityOcclusionStrength > 0.0) {
          reflectedLight.indirectDiffuse *= mix(1.0, cityAmbientOcclusion(), cityOcclusionStrength);
        }
      ` : '#include <aomap_fragment>').replace('#include <tonemapping_fragment>', `
        float heightDensity = (cityFogLayer(cameraPosition.y) + cityFogLayer(cityWorldPosition.y)
          + 4.0 * cityFogLayer(mix(cameraPosition.y, cityWorldPosition.y, 0.5))) / 6.0;
        float fogDepth = cityFogDensity * heightDensity * distance(cameraPosition, cityWorldPosition);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, cityFogColor, 1.0 - exp(-fogDepth * fogDepth));
        #include <tonemapping_fragment>
      `);
      if (environmentSpecular !== 1) {
        shader.uniforms.environmentSpecular = { value: environmentSpecular };
        shader.fragmentShader = `uniform float environmentSpecular;
${shader.fragmentShader}`
          .replace('#include <lights_fragment_maps>', `
            #include <lights_fragment_maps>
            radiance *= environmentSpecular;
            #ifdef USE_CLEARCOAT
              clearcoatRadiance *= environmentSpecular;
            #endif
          `);
      }
    };
    material.customProgramCacheKey = () => `cityAtmosphere/${Number(occlusion)}/${environmentSpecular}`;
    material.needsUpdate = true;
  }

  return {
    fogDensity: uniforms.cityFogDensity,
    fogColor: uniforms.cityFogColor.value,
    setOcclusionStrength(value) {
      aoStrength = value;
      uniforms.cityOcclusionStrength.value = divisor ? value : 0;
    },
    setQuality(aoDivisor) {
      if (divisor === aoDivisor) return;
      divisor = aoDivisor;
      uniforms.cityOcclusionStrength.value = divisor ? aoStrength : 0;
      uniforms.cityDepth.value = divisor ? depthTexture : null;
      uniforms.cityOcclusion.value = divisor ? filteredOcclusion.texture : null;
      occlusionReady = false;
      if (!divisor) {
        resizeDepth(1, 1);
        rawOcclusion.setSize(1, 1);
        filteredOcclusion.setSize(1, 1);
        resolution.set(1, 1);
      }
    },
    setCity(groundHeight, city) {
      for (const material of new Set(depthScene.children.map(mesh => mesh.material))) material.dispose();
      depthScene.clear();
      uniforms.cityGroundHeight.value = groundHeight;
      city.updateWorldMatrix(true, true);
      const depthMaterials = new Map();
      city.traverse(object => {
        const { material } = object;
        if (!object.isMesh || !object.visible || !object.layers.test(camera.layers) || !material?.isMeshStandardMaterial) return;
        const stationary = !object.userData.practiceTarget;
        addAtmosphere(material, { occlusion: stationary });
        // Decals share the depth of the underlying street and walls.
        if (material.polygonOffset || !material.depthWrite || !stationary) return;
        if (!depthMaterials.has(material)) {
          depthMaterials.set(material, new THREE.MeshDepthMaterial({
            side: material.side,
            map: material.alphaTest > 0 ? material.map : null,
            alphaMap: material.alphaMap,
            alphaTest: material.alphaTest,
            opacity: material.opacity,
            colorWrite: false,
          }));
        }
        const mesh = new THREE.Mesh(object.geometry, depthMaterials.get(material));
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(object.matrixWorld);
        depthScene.add(mesh);
      });
      occlusionReady = false;
    },
    prepareActor(root) {
      root.traverse(object => {
        if (!object.isSkinnedMesh) return;
        for (const material of [].concat(object.material)) addAtmosphere(material);
      });
    },
    render() {
      if (!depthScene.children.length || uniforms.cityOcclusionStrength.value === 0) return;
      renderer.getDrawingBufferSize(screenSize);
      const width = Math.max(1, Math.ceil(screenSize.x / divisor));
      const height = Math.max(1, Math.ceil(screenSize.y / divisor));
      const resized = resolution.x !== width || resolution.y !== height;
      if (occlusionReady && !resized && lastView.equals(camera.matrixWorld) &&
          lastProjection.equals(camera.projectionMatrix)) return;
      if (resized) {
        resolution.set(width, height);
        resizeDepth(width, height);
        rawOcclusion.setSize(width, height);
        filteredOcclusion.setSize(width, height);
      }
      const target = renderer.getRenderTarget();
      try {
        renderer.setRenderTarget(depthTarget);
        renderer.clearDepth();
        renderer.render(depthScene, camera);
        renderer.setRenderTarget(rawOcclusion);
        quad.material = gtao;
        quad.render(renderer);
        renderer.setRenderTarget(filteredOcclusion);
        quad.material = denoise;
        quad.render(renderer);
      } finally {
        renderer.setRenderTarget(target);
      }
      lastView.copy(camera.matrixWorld);
      lastProjection.copy(camera.projectionMatrix);
      occlusionReady = true;
    },
  };
}
