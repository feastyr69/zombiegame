import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const vertexShader = `
  varying vec2 imageUv;
  void main() {
    imageUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export function createFrameEffects(renderer) {
  const gl = renderer.getContext();
  const target = new THREE.WebGLRenderTarget(1, 1, { resolveDepthBuffer: false });
  let hdrAvailable = false;
  if (renderer.extensions.has('EXT_color_buffer_float')) {
    target.texture.type = THREE.HalfFloatType;
    renderer.setRenderTarget(target);
    hdrAvailable = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    renderer.setRenderTarget(null);
    target.dispose();
  }
  if (!hdrAvailable) target.texture.type = THREE.UnsignedByteType;
  const samples = hdrAvailable
    ? Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES))
    : [];
  const bloomX = new THREE.WebGLRenderTarget(1, 1, { type: target.texture.type, depthBuffer: false });
  const bloomY = bloomX.clone();
  const exposure = [bloomX.clone(), bloomX.clone()];
  const weaponTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: target.texture.type, resolveDepthBuffer: false,
  });
  const clearColor = new THREE.Color();
  const renderTargetSize = new THREE.Vector2();
  const rotation = new THREE.Quaternion();
  const previousPose = new THREE.Quaternion();
  const rotationMatrix = new THREE.Matrix4();
  const quad = new FullScreenQuad(null);
  let previousPoseReady = false;
  let exposureIndex = 0;
  let exposureReady = false;
  let bloomStrength = 0;
  let balanced = false;

  function pass(uniforms, fragmentShader) {
    return new THREE.ShaderMaterial({
      vertexShader, fragmentShader, depthTest: false, depthWrite: false,
      uniforms: Object.fromEntries(Object.entries(uniforms).map(([key, value]) => [key, { value }])),
    });
  }

  const meter = pass({ image: target.texture, previous: null, dt: 0, ready: false }, `
    uniform sampler2D image;
    uniform sampler2D previous;
    uniform float dt;
    uniform bool ready;
    void main() {
      float logLight = 0.0;
      for (int y = 0; y < 4; ++y) {
        for (int x = 0; x < 6; ++x) {
          vec2 uv = vec2(0.22, 0.14) + vec2(float(x), float(y)) * vec2(0.112, 0.20);
          float light = dot(texture2D(image, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
          logLight += log(max(0.032, min(light, 0.7)));
        }
      }
      float desired = clamp(pow(0.36 / exp(logLight / 24.0), 0.35), 0.92, 1.08);
      float last = ready ? texture2D(previous, vec2(0.5)).r : 1.0;
      float blend = 1.0 - exp(-dt * 0.65);
      gl_FragColor = vec4(mix(last, desired, blend), 0.0, 0.0, 1.0);
    }
  `);

  const bloomPass = pass({
    image: null, stepUv: new THREE.Vector2(), extract: true, singlePass: false,
    threshold: new THREE.Vector2(hdrAvailable ? 1.35 : 0.58, hdrAvailable ? 2.7 : 0.98),
  }, `
    varying vec2 imageUv;
    uniform sampler2D image;
    uniform vec2 stepUv;
    uniform vec2 threshold;
    uniform bool extract;
    uniform bool singlePass;

    vec3 sampleLight(vec2 uv) {
      vec3 color = texture2D(image, uv).rgb;
      if (!extract) return color;
      float peak = max(color.r, max(color.g, color.b));
      return min(color, vec3(7.0)) * smoothstep(threshold.x, threshold.y, peak);
    }

    void main() {
      vec3 light;
      if (singlePass) {
        vec2 diagonal = vec2(stepUv.x, -stepUv.y);
        light = 0.25 * (sampleLight(imageUv + stepUv) + sampleLight(imageUv - stepUv)
          + sampleLight(imageUv + diagonal) + sampleLight(imageUv - diagonal));
      } else {
        light = sampleLight(imageUv) * 0.40;
        light += (sampleLight(imageUv + stepUv) + sampleLight(imageUv - stepUv)) * 0.24;
        light += (sampleLight(imageUv + 2.0 * stepUv) + sampleLight(imageUv - 2.0 * stepUv)) * 0.06;
      }
      gl_FragColor = vec4(light, 1.0);
    }
  `);

  const weaponBlur = pass({
    image: weaponTarget.texture, stepUv: new THREE.Vector2(), balanced: false,
  }, `
    varying vec2 imageUv;
    uniform sampler2D image;
    uniform vec2 stepUv;
    uniform bool balanced;

    void main() {
      vec2 x = vec2(stepUv.x, 0.0);
      vec2 y = vec2(0.0, stepUv.y);
      vec4 center = texture2D(image, imageUv);
      vec4 sides = texture2D(image, imageUv + x) + texture2D(image, imageUv - x)
        + texture2D(image, imageUv + y) + texture2D(image, imageUv - y);
      gl_FragColor = center * 0.36 + sides * 0.16;
      if (balanced) {
        vec2 diagonal = stepUv * 0.71;
        vec2 mirrored = vec2(diagonal.x, -diagonal.y);
        vec4 corners = texture2D(image, imageUv + diagonal) + texture2D(image, imageUv - diagonal)
          + texture2D(image, imageUv + mirrored) + texture2D(image, imageUv - mirrored);
        gl_FragColor = center * 0.36 + sides * 0.10 + corners * 0.06;
      }
    }
  `);
  // The transparent weapon texture already stores color weighted by coverage.
  weaponBlur.transparent = true;
  weaponBlur.blending = THREE.CustomBlending;
  weaponBlur.blendSrc = THREE.OneFactor;
  weaponBlur.blendDst = THREE.OneMinusSrcAlphaFactor;
  weaponBlur.toneMapped = false;

  const output = pass({
    image: target.texture, bloom: bloomX.texture, exposure: null, pixelUv: new THREE.Vector2(),
    aspect: 1, aim: 0, bloomStrength: 0, lensEnabled: false, useExposure: false, balanced: false,
    poseDelta: new THREE.Matrix3(), projectionScale: new THREE.Vector2(1, 1), turnBlur: 0, sprintBlur: 0,
  }, `
    varying vec2 imageUv;
    uniform sampler2D image;
    uniform sampler2D bloom;
    uniform sampler2D exposure;
    uniform vec2 pixelUv;
    uniform float aspect;
    uniform float aim;
    uniform float bloomStrength;
    uniform bool lensEnabled;
    uniform bool useExposure;
    uniform bool balanced;
    uniform mat3 poseDelta;
    uniform vec2 projectionScale;
    uniform float turnBlur;
    uniform float sprintBlur;

    vec2 blurSpan(vec2 uv) {
      vec2 sprint = (uv - 0.5) * sprintBlur;
      vec2 turn = vec2(0.0);
      if (turnBlur > 0.0) {
        // Project the same ray through the previous orientation to find its image motion.
        vec3 previousRay = poseDelta * vec3((uv * 2.0 - 1.0) / projectionScale, -1.0);
        vec2 previousUv = 0.5 + 0.5 * previousRay.xy * projectionScale / max(-previousRay.z, 0.1);
        turn = (uv - previousUv) * turnBlur;
      }
      vec2 span = turn + sprint;
      float distance = length(span * vec2(aspect, 1.0));
      return span * (min(distance, 0.06) / max(distance, 0.00001)) * mix(1.0, 0.2, aim);
    }

    void main() {
      vec2 uv = imageUv;
      vec2 fringe = vec2(0.0);
      float vignette = 1.0;
      if (lensEnabled) {
        vec2 p = imageUv * 2.0 - 1.0;
        vec2 sensor = vec2(aspect, 1.0);
        float radius = length(p * sensor) / length(sensor);
        float angle = 0.88;
        float r = max(radius, 0.00001);
        // Invert an equidistant lens projection against the rectilinear render.
        float scale = tan(r * angle) / (r * tan(angle));
        float strength = mix(1.0, 0.16, aim);
        uv = 0.5 + 0.5 * p * mix(1.0, scale, strength);
        fringe = p * pixelUv * smoothstep(0.53, 1.0, radius) * strength * 1.15;
        float aperture = length((imageUv - vec2(0.5, 0.515)) * vec2(1.72, 2.18));
        vignette -= 0.76 * smoothstep(0.56, 1.22, aperture);
      }

      vec3 center = texture2D(image, uv).rgb;
      if (lensEnabled) {
        center.r = texture2D(image, clamp(uv + fringe, 0.0, 1.0)).r;
        center.b = texture2D(image, clamp(uv - fringe, 0.0, 1.0)).b;
      }
      vec3 color = center;
      if (turnBlur > 0.0 || sprintBlur > 0.0) {
        vec2 span = blurSpan(uv);
        vec2 first = span * (balanced ? 0.1667 : 0.5);
        color += texture2D(image, uv + first).rgb + texture2D(image, uv - first).rgb;
        if (balanced) {
          vec2 second = span * 0.3333;
          vec2 third = span * 0.5;
          color += texture2D(image, uv + second).rgb + texture2D(image, uv - second).rgb;
          color += texture2D(image, uv + third).rgb + texture2D(image, uv - third).rgb;
        }
        color /= balanced ? 7.0 : 3.0;
      }

      color += bloomStrength * texture2D(bloom, uv).rgb;
      if (useExposure) color *= texture2D(exposure, vec2(0.5)).r;
      gl_FragColor = vec4(max(color, vec3(0.0)) * vignette, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb *= 0.88;
    }
  `);

  function draw(material, destination) {
    quad.material = material;
    renderer.setRenderTarget(destination);
    quad.render(renderer);
  }

  return {
    hdrAvailable,
    setQuality(quality) {
      balanced = quality.hdr && hdrAvailable;
      const sampleCount = balanced ? (samples.find(count => count <= quality.samples) ?? 0) : 0;
      if (target.samples !== sampleCount) {
        target.dispose();
        target.samples = sampleCount;
      }
      if (!balanced) {
        bloomY.dispose();
        for (const buffer of exposure) buffer.dispose();
      }
      bloomStrength = quality.bloom;
      exposureReady = previousPoseReady = false;
    },
    resetExposure() { exposureReady = false; },
    resetMotion() { previousPoseReady = false; },
    begin() {
      renderer.getDrawingBufferSize(renderTargetSize);
      target.setSize(Math.max(1, renderTargetSize.x), Math.max(1, renderTargetSize.y));
      const divisor = balanced ? 4 : 8;
      const width = Math.max(1, Math.ceil(target.width / divisor));
      const height = Math.max(1, Math.ceil(target.height / divisor));
      bloomX.setSize(width, height);
      if (balanced) bloomY.setSize(width, height);
      renderer.setRenderTarget(target);
    },
    finishWorld(dt) {
      if (!balanced) return;
      meter.uniforms.previous.value = exposure[exposureIndex].texture;
      meter.uniforms.ready.value = exposureReady;
      meter.uniforms.dt.value = dt;
      exposureIndex = 1 - exposureIndex;
      draw(meter, exposure[exposureIndex]);
      exposureReady = true;
      renderer.setRenderTarget(target);
    },
    beginWeapon(aim) {
      if (aim <= 0.001) {
        renderer.clearDepth();
        return false;
      }

      weaponTarget.setSize(target.width, target.height);
      renderer.setRenderTarget(weaponTarget);
      renderer.getClearColor(clearColor);
      const clearAlpha = renderer.getClearAlpha();
      renderer.setClearColor(0, 0);
      renderer.clear();
      renderer.setClearColor(clearColor, clearAlpha);

      const radius = 0.0045 * aim;
      weaponBlur.uniforms.stepUv.value.set(radius * target.height / target.width, radius);
      weaponBlur.uniforms.balanced.value = balanced;
      return true;
    },
    endWeapon() {
      draw(weaponBlur, target);
    },
    end({ aim, reducedMotion, survival, active, dt, sprint, camera }) {
      const bloom = bloomPass.uniforms;
      bloom.image.value = target.texture;
      bloom.stepUv.value.set(0.85 / bloomX.width, balanced ? 0 : 0.85 / bloomX.height);
      bloom.extract.value = true;
      bloom.singlePass.value = !balanced;
      draw(bloomPass, bloomX);
      if (balanced) {
        bloom.image.value = bloomX.texture;
        bloom.stepUv.value.set(0, 0.85 / bloomY.height);
        bloom.extract.value = false;
        draw(bloomPass, bloomY);
      }

      const uniforms = output.uniforms;
      const validMotion = active && survival && !reducedMotion && dt > 0 && dt < 0.12;
      const projection = camera.projectionMatrix.elements;
      uniforms.projectionScale.value.set(projection[0], projection[5]);
      uniforms.turnBlur.value = 0;
      if (validMotion && previousPoseReady) {
        const speed = previousPose.angleTo(camera.quaternion) / dt;
        const amount = THREE.MathUtils.smoothstep(speed, 0.7, 4);
        rotation.copy(previousPose).invert().multiply(camera.quaternion);
        uniforms.poseDelta.value.setFromMatrix4(rotationMatrix.makeRotationFromQuaternion(rotation));
        uniforms.turnBlur.value = amount * Math.min(2, 1 / (45 * dt));
      }
      previousPose.copy(camera.quaternion);
      previousPoseReady = validMotion;
      uniforms.sprintBlur.value = validMotion ? sprint * 0.09 : 0;
      uniforms.pixelUv.value.set(1 / target.width, 1 / target.height);
      uniforms.aspect.value = target.width / target.height;
      uniforms.bloomStrength.value = bloomStrength;
      uniforms.bloom.value = balanced ? bloomY.texture : bloomX.texture;
      uniforms.balanced.value = balanced;
      uniforms.lensEnabled.value = survival;
      uniforms.useExposure.value = balanced;
      uniforms.exposure.value = balanced ? exposure[exposureIndex].texture : null;
      uniforms.aim.value = aim;
      draw(output, null);
    },
  };
}
