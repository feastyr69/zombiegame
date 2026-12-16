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
  if (!renderer.extensions.has('EXT_color_buffer_float')) return null;
  const gl = renderer.getContext();
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES);
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: Array.from(samples).find(count => count <= 4) ?? 0,
    resolveDepthBuffer: false,
  });
  const focused = target.clone();
  const bloomX = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const bloomY = bloomX.clone();
  const focus = new THREE.ShaderMaterial({
    vertexShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      image: { value: target.texture },
      pixelUv: { value: new THREE.Vector2() },
      aspect: { value: 1 },
      aim: { value: 0 },
    },
    fragmentShader: `
      varying vec2 imageUv;
      uniform sampler2D image;
      uniform vec2 pixelUv;
      uniform float aspect;
      uniform float aim;

      void main() {
        vec3 center = texture2D(image, imageUv).rgb;
        float radius = length((imageUv - 0.5) * vec2(aspect, 1.0));
        float blur = smoothstep(0.23, 0.52, radius) * aim;
        if (blur <= 0.001) {
          gl_FragColor = vec4(center, 1.0);
          return;
        }
        vec2 stepUv = 3.5 * blur * pixelUv;
        vec2 dx = vec2(stepUv.x, 0.0);
        vec2 dy = vec2(0.0, stepUv.y);
        vec3 color = 4.0 * center;
        color += 2.0 * (texture2D(image, imageUv + dx).rgb + texture2D(image, imageUv - dx).rgb
                      + texture2D(image, imageUv + dy).rgb + texture2D(image, imageUv - dy).rgb);
        color += texture2D(image, imageUv + dx + dy).rgb + texture2D(image, imageUv + dx - dy).rgb
               + texture2D(image, imageUv - dx + dy).rgb + texture2D(image, imageUv - dx - dy).rgb;
        gl_FragColor = vec4(mix(center, color / 16.0, blur), 1.0);
      }
    `,
  });
  const blur = new THREE.ShaderMaterial({
    vertexShader,
    depthTest: false,
    depthWrite: false,
    uniforms: { image: { value: null }, stepUv: { value: new THREE.Vector2() }, extract: { value: true } },
    fragmentShader: `
      varying vec2 imageUv;
      uniform sampler2D image;
      uniform vec2 stepUv;
      uniform bool extract;

      vec3 sampleLight(vec2 uv) {
        vec3 color = texture2D(image, uv).rgb;
        if (!extract) return color;
        float peak = max(color.r, max(color.g, color.b));
        return min(color, vec3(8.0)) * smoothstep(1.65, 3.0, peak);
      }

      void main() {
        vec3 light = sampleLight(imageUv) * 0.40;
        light += (sampleLight(imageUv + stepUv) + sampleLight(imageUv - stepUv)) * 0.24;
        light += (sampleLight(imageUv + 2.0 * stepUv) + sampleLight(imageUv - 2.0 * stepUv)) * 0.06;
        gl_FragColor = vec4(light, 1.0);
      }
    `,
  });
  const output = new THREE.ShaderMaterial({
    vertexShader,
    depthTest: false,
    depthWrite: false,
    uniforms: { image: { value: target.texture }, bloom: { value: bloomY.texture } },
    fragmentShader: `
      varying vec2 imageUv;
      uniform sampler2D image;
      uniform sampler2D bloom;
      void main() {
        gl_FragColor = vec4(texture2D(image, imageUv).rgb + 0.16 * texture2D(bloom, imageUv).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const quad = new FullScreenQuad(blur);
  const size = new THREE.Vector2();
  let composite = target;

  return {
    begin() {
      renderer.getDrawingBufferSize(size);
      target.setSize(Math.max(1, size.x), Math.max(1, size.y));
      const width = Math.max(1, Math.ceil(size.x / 4));
      const height = Math.max(1, Math.ceil(size.y / 4));
      bloomX.setSize(width, height);
      bloomY.setSize(width, height);
      composite = target;
      renderer.setRenderTarget(composite);
    },
    focusWorld(aimAmount) {
      if (aimAmount <= 0.001) return;
      focused.setSize(target.width, target.height);
      const pixelRatio = renderer.getPixelRatio();
      focus.uniforms.pixelUv.value.set(pixelRatio / target.width, pixelRatio / target.height);
      focus.uniforms.aspect.value = target.width / target.height;
      focus.uniforms.aim.value = aimAmount;
      quad.material = focus;
      renderer.setRenderTarget(focused);
      quad.render(renderer);
      composite = focused;
    },
    end() {
      quad.material = blur;
      blur.uniforms.image.value = composite.texture;
      blur.uniforms.stepUv.value.set(0.85 / bloomX.width, 0);
      blur.uniforms.extract.value = true;
      renderer.setRenderTarget(bloomX);
      quad.render(renderer);
      blur.uniforms.image.value = bloomX.texture;
      blur.uniforms.stepUv.value.set(0, 0.85 / bloomY.height);
      blur.uniforms.extract.value = false;
      renderer.setRenderTarget(bloomY);
      quad.render(renderer);
      renderer.setRenderTarget(null);
      quad.material = output;
      output.uniforms.image.value = composite.texture;
      quad.render(renderer);
    },
  };
}
