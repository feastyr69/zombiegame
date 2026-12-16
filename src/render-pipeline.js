import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

export function createRenderPipeline(renderer, scene, camera) {
  if (!renderer.extensions.has('EXT_color_buffer_float')) return null;

  const gl = renderer.getContext();
  const sampleCounts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
  const samples = sampleCounts.find(count => count <= 4) ?? 0;
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });
  const gtao = new GTAOPass(scene, camera, 1, 1, undefined,
    { radius: 0.32, thickness: 0.45, samples: 16 }, { samples: 12, radius: 5 });
  // Composite the denoised map in the existing aim-blur shader in linear color.
  gtao.output = GTAOPass.OUTPUT.Off;
  const uniforms = {
    world: { value: target.texture },
    occlusion: { value: gtao.gtaoMap },
    pixel: { value: new THREE.Vector2() },
    aspect: { value: 1 },
    amount: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 screenUv;
      void main() {
        screenUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D world;
      uniform sampler2D occlusion;
      uniform vec2 pixel;
      uniform float aspect;
      uniform float amount;
      varying vec2 screenUv;

      vec3 sampleWorld(vec2 uv) {
        float ao = clamp(texture2D(occlusion, uv).r, 0.0, 1.0);
        return texture2D(world, uv).rgb * mix(1.0, ao, 0.25);
      }

      void main() {
        vec2 centerOffset = (screenUv - 0.5) * vec2(aspect, 1.0);
        float radius = 2.0 * amount * smoothstep(0.14, 0.60, length(centerOffset));
        vec3 color = sampleWorld(screenUv);
        if (radius > 0.0) {
          vec2 stepSize = radius * pixel;
          color *= 4.0;
          color += sampleWorld(screenUv + vec2(stepSize.x, 0.0)) * 2.0;
          color += sampleWorld(screenUv - vec2(stepSize.x, 0.0)) * 2.0;
          color += sampleWorld(screenUv + vec2(0.0, stepSize.y)) * 2.0;
          color += sampleWorld(screenUv - vec2(0.0, stepSize.y)) * 2.0;
          color += sampleWorld(screenUv + stepSize);
          color += sampleWorld(screenUv - stepSize);
          color += sampleWorld(screenUv + vec2(stepSize.x, -stepSize.y));
          color += sampleWorld(screenUv + vec2(-stepSize.x, stepSize.y));
          color /= 16.0;
        }
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const screen = new THREE.Scene();
  const screenCamera = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  screen.add(quad);
  const bufferSize = new THREE.Vector2();
  let ready = false;

  function checkTargets() {
    return [target, gtao.normalRenderTarget, gtao.gtaoRenderTarget, gtao.pdRenderTarget].every(buffer => {
      renderer.setRenderTarget(buffer);
      return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    });
  }

  return {
    resize(width, height) {
      renderer.getDrawingBufferSize(bufferSize);
      target.setSize(bufferSize.x, bufferSize.y);
      gtao.setSize(Math.max(1, Math.ceil(bufferSize.x / 2)), Math.max(1, Math.ceil(bufferSize.y / 2)));
      uniforms.pixel.value.set(1 / width, 1 / height);
      uniforms.aspect.value = width / height;
      ready = checkTargets();
      if (!ready && target.samples > 0) {
        target.dispose();
        target.samples = 0;
        ready = checkTargets();
      }
      renderer.setRenderTarget(null);
    },
    render(amount, occlusionExclusions) {
      if (!ready) return false;
      uniforms.amount.value = amount;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);

      // The normals override would otherwise write depth for the sky and fence sheets.
      const visibleExclusions = occlusionExclusions.filter(mesh => mesh.visible);
      for (const mesh of visibleExclusions) mesh.visible = false;
      try {
        gtao.render(renderer);
      } finally {
        for (const mesh of visibleExclusions) mesh.visible = true;
        renderer.setRenderTarget(null);
      }
      renderer.render(screen, screenCamera);
      return true;
    },
  };
}
