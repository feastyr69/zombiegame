import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Ray, ShaderMaterial, Vector3 } from 'three';

const side = 5;
const radius = 0.52;

export function createZombieContactShadow(scene, collision) {
  const positions = new BufferAttribute(new Float32Array(side * side * 3), 3);
  const indices = new BufferAttribute(new Uint16Array((side - 1) ** 2 * 6), 1);
  const uvs = new Float32Array(side * side * 2);
  const samples = new Array(side * side);
  for (let i = 0; i < samples.length; i++) {
    uvs[i * 2] = (i % side) / (side - 1);
    uvs[i * 2 + 1] = Math.floor(i / side) / (side - 1);
  }
  positions.setUsage(DynamicDrawUsage);
  indices.setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { opacity: { value: 0.66 } },
    vertexShader: `
      varying vec2 footprint;
      void main() {
        footprint = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float opacity;
      varying vec2 footprint;
      void main() {
        float falloff = 1.0 - smoothstep(0.1, 1.0, length(footprint));
        gl_FragColor = vec4(0.0, 0.0, 0.0, opacity * falloff * falloff);
      }
    `,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Zombie contact shadow';
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);

  const down = new Ray(new Vector3(), new Vector3(0, -1, 0));
  const sight = new Ray();
  const normal = new Vector3();
  const last = new Vector3(Infinity, Infinity, Infinity);
  let indexCount = 0;

  function addTriangle(a, b, c) {
    if (![samples[a], samples[b], samples[c]].every(Boolean)) return;
    const low = Math.min(samples[a].y, samples[b].y, samples[c].y);
    const high = Math.max(samples[a].y, samples[b].y, samples[c].y);
    if (high - low > 0.13) return;
    indices.setX(indexCount++, a);
    indices.setX(indexCount++, b);
    indices.setX(indexCount++, c);
  }

  return {
    update(feet) {
      if (last.distanceToSquared(feet) < 0.085 ** 2) return;
      last.copy(feet);
      sight.origin.copy(feet).y += 0.18;
      for (let i = 0; i < samples.length; i++) {
        down.origin.set(feet.x + (uvs[i * 2] * 2 - 1) * radius, feet.y + 0.29,
          feet.z + (uvs[i * 2 + 1] * 2 - 1) * radius);
        const hit = collision.rayIntersect(down);
        samples[i] = undefined;
        if (!hit || hit.distance > 0.56 || hit.triangle.getNormal(normal).y < 0.72) continue;
        sight.direction.subVectors(hit.position, sight.origin).y += 0.18;
        const distance = sight.direction.length();
        if (distance > 0.035) {
          sight.direction.multiplyScalar(1 / distance);
          const blocker = collision.rayIntersect(sight);
          if (blocker && blocker.distance < distance - 0.025) continue;
        }
        samples[i] = hit.position;
        positions.setXYZ(i, hit.position.x, hit.position.y + 0.007, hit.position.z);
      }
      indexCount = 0;
      for (let z = 0; z < side - 1; z++) {
        for (let x = 0; x < side - 1; x++) {
          const a = z * side + x;
          addTriangle(a, a + side, a + 1);
          addTriangle(a + 1, a + side, a + side + 1);
        }
      }
      geometry.setDrawRange(0, indexCount);
      positions.needsUpdate = indices.needsUpdate = true;
      mesh.visible = indexCount > 0;
    },
    fade(amount) { material.uniforms.opacity.value = 0.66 * amount; },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
