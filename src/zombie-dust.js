import { BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector3 } from 'three';

export function createLandingDust(scene) {
  const count = 100;
  const positions = new Float32Array(count * 3);
  const opacity = new Float32Array(count);
  const sizes = new Float32Array(count);
  const particles = Array.from({ length: count }, () => ({ velocity: new Vector3(), life: 0, duration: 1 }));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('opacity', new BufferAttribute(opacity, 1));
  geometry.setAttribute('size', new BufferAttribute(sizes, 1));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { viewportHeight: { value: 600 } },
    vertexShader: `
      attribute float opacity;
      attribute float size;
      uniform float viewportHeight;
      varying float vOpacity;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        gl_PointSize = clamp(size * viewportHeight * projectionMatrix[1][1] / max(-view.z * 2.0, 0.1), 1.0, 64.0);
        vOpacity = opacity;
      }
    `,
    fragmentShader: `
      varying float vOpacity;
      void main() {
        float softEdge = 1.0 - smoothstep(0.12, 0.5, distance(gl_PointCoord, vec2(0.5)));
        gl_FragColor = vec4(0.36, 0.27, 0.19, vOpacity * softEdge);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const cloud = new Points(geometry, material);
  cloud.visible = false;
  cloud.frustumCulled = false;
  cloud.onBeforeRender = renderer => {
    material.uniforms.viewportHeight.value = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
  };
  scene.add(cloud);
  let cursor = 0;
  return {
    spawn(position, heavy) {
      for (let i = 0; i < (heavy ? 19 : 9); i++) {
        const particle = particles[cursor];
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.5 + Math.random() * (heavy ? 2.1 : 1.25);
        particle.velocity.set(Math.cos(angle) * speed, 0.3 + Math.random() * 0.65, Math.sin(angle) * speed);
        particle.duration = particle.life = 0.35 + Math.random() * 0.43;
        positions.set([position.x, position.y + 0.07, position.z], cursor * 3);
        cursor = (cursor + 1) % count;
      }
    },
    update(dt) {
      let visible = false;
      for (let i = 0; i < count; i++) {
        const particle = particles[i];
        if (particle.life <= 0) continue;
        particle.life -= dt;
        const amount = Math.max(0, particle.life / particle.duration);
        opacity[i] = amount * (1 - amount * 0.5) * 0.36;
        sizes[i] = 0.12 + 0.44 * (1 - amount);
        positions[i * 3] += particle.velocity.x * dt;
        positions[i * 3 + 1] += particle.velocity.y * dt;
        positions[i * 3 + 2] += particle.velocity.z * dt;
        particle.velocity.multiplyScalar(Math.exp(-2 * dt));
        visible ||= amount > 0;
      }
      cloud.visible = visible;
      if (visible) for (const attribute of Object.values(geometry.attributes)) attribute.needsUpdate = true;
    },
    clear() {
      for (const particle of particles) particle.life = 0;
      opacity.fill(0);
      cloud.visible = false;
    },
  };
}
