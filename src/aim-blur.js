import * as THREE from 'three';

export function createAimBlur(renderer) {
  if (!renderer.extensions?.has('EXT_color_buffer_float')) return null;

  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const uniforms = {
    world: { value: target.texture },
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
      uniform vec2 pixel;
      uniform float aspect;
      uniform float amount;
      varying vec2 screenUv;

      void main() {
        vec2 centerOffset = (screenUv - 0.5) * vec2(aspect, 1.0);
        float radius = 2.0 * amount * smoothstep(0.14, 0.60, length(centerOffset));
        vec2 stepSize = radius * pixel;
        vec3 color = texture2D(world, screenUv).rgb * 4.0;
        color += texture2D(world, screenUv + vec2(stepSize.x, 0.0)).rgb * 2.0;
        color += texture2D(world, screenUv - vec2(stepSize.x, 0.0)).rgb * 2.0;
        color += texture2D(world, screenUv + vec2(0.0, stepSize.y)).rgb * 2.0;
        color += texture2D(world, screenUv - vec2(0.0, stepSize.y)).rgb * 2.0;
        color += texture2D(world, screenUv + stepSize).rgb;
        color += texture2D(world, screenUv - stepSize).rgb;
        color += texture2D(world, screenUv + vec2(stepSize.x, -stepSize.y)).rgb;
        color += texture2D(world, screenUv + vec2(-stepSize.x, stepSize.y)).rgb;
        gl_FragColor = vec4(color / 16.0, 1.0);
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

  return {
    resize(width, height) {
      renderer.getDrawingBufferSize(bufferSize);
      target.setSize(bufferSize.x, bufferSize.y);
      uniforms.pixel.value.set(1 / width, 1 / height);
      uniforms.aspect.value = width / height;
      const gl = renderer.getContext();
      renderer.setRenderTarget(target);
      ready = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      renderer.setRenderTarget(null);
      if (!ready) target.dispose();
    },
    render(scene, camera, amount) {
      if (!ready) return false;
      uniforms.amount.value = amount;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(screen, screenCamera);
      return true;
    },
  };
}
