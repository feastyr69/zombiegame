import {
  CanvasTexture, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh,
  MeshLambertMaterial, Object3D, PlaneGeometry, Ray, ShaderMaterial, Vector3,
} from 'three';

const up = new Vector3(0, 1, 0);
const planeNormal = new Vector3(0, 0, 1);
const vary = (min, max) => min + Math.random() * (max - min);

function splatterTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const paint = canvas.getContext('2d');
  paint.translate(64, 64);
  paint.fillStyle = 'white';

  // Start with a puddle and pull its rim into narrow fingers.
  const rim = Array.from({ length: 32 }, () => vary(25, 36));
  paint.beginPath();
  paint.moveTo((Math.cos(-Math.PI / 16) * rim.at(-1) + rim[0]) / 2,
    Math.sin(-Math.PI / 16) * rim.at(-1) * 0.4);
  for (let i = 0; i < rim.length; i++) {
    const angle = i * Math.PI / 16;
    const x = Math.cos(angle) * rim[i];
    const y = Math.sin(angle) * rim[i] * 0.8;
    const nextAngle = (i + 1) * Math.PI / 16;
    const next = rim[(i + 1) % rim.length];
    paint.quadraticCurveTo(x, y, (x + Math.cos(nextAngle) * next) / 2, (y + Math.sin(nextAngle) * next * 0.8) / 2);
  }
  paint.closePath();
  paint.fill();

  for (let i = 0; i < 22; i++) {
    const angle = vary(0, Math.PI * 2);
    const distance = vary(25, 55);
    paint.beginPath();
    paint.ellipse(Math.cos(angle) * distance, Math.sin(angle) * distance * 0.83,
      vary(2, 10), vary(0.8, 4.0), angle, 0, Math.PI * 2);
    paint.fill();
  }
  return new CanvasTexture(canvas);
}

export function createZombieBlood(scene, collision) {
  const capacity = 384;
  const droplets = Array.from({ length: capacity }, () => ({
    position: new Vector3(), velocity: new Vector3(), probe: new Vector3(),
    age: 0, life: 0, width: 0, length: 0, opacity: 0,
  }));
  const geometry = new PlaneGeometry();
  const opacity = new InstancedBufferAttribute(new Float32Array(capacity), 1);
  geometry.setAttribute('sprayOpacity', opacity.setUsage(DynamicDrawUsage));
  const spray = new InstancedMesh(geometry, new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float sprayOpacity;
      varying vec2 sprayUV;
      varying float alpha;

      void main() {
        vec4 center = modelViewMatrix * instanceMatrix[3];
        vec2 axis = (modelViewMatrix * instanceMatrix[1]).xy;
        float projectedLength = length(axis);
        vec2 along = projectedLength > 0.0001 ? axis / projectedLength : vec2(0.0, 1.0);
        vec2 across = vec2(along.y, -along.x);
        float width = length(instanceMatrix[0].xyz);
        center.xy += across * position.x * width + along * position.y * max(width, projectedLength);
        gl_Position = projectionMatrix * center;
        sprayUV = uv * 2.0 - 1.0;
        alpha = sprayOpacity;
      }
    `,
    fragmentShader: `
      varying vec2 sprayUV;
      varying float alpha;

      void main() {
        float taper = mix(0.42, 1.0, sprayUV.y * 0.5 + 0.5);
        vec2 shape = vec2(sprayUV.x / taper, sprayUV.y);
        float plume = 1.0 - smoothstep(0.15, 1.0, length(shape));
        gl_FragColor = vec4(mix(vec3(0.078, 0.0015, 0.003), vec3(0.17, 0.004, 0.008), plume), alpha * plume);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }), capacity);
  const markCapacity = 1024;
  const markGeometry = new PlaneGeometry();
  const markOpacity = new InstancedBufferAttribute(new Float32Array(markCapacity), 1);
  markGeometry.setAttribute('markOpacity', markOpacity.setUsage(DynamicDrawUsage));
  const markMaterial = new MeshLambertMaterial({
    map: splatterTexture(), alphaTest: 0.4, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  markMaterial.onBeforeCompile = shader => {
    shader.vertexShader = `attribute float markOpacity; varying float stainOpacity;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nstainOpacity = markOpacity;');
    shader.fragmentShader = `varying float stainOpacity;\n${shader.fragmentShader}`
      .replace('#include <alphatest_fragment>',
        '#include <alphatest_fragment>\nif (stainOpacity <= 0.0) discard;\ndiffuseColor.a *= stainOpacity;');
  };
  const marks = new InstancedMesh(markGeometry, markMaterial, markCapacity);
  const markLifetimes = new Float32Array(markCapacity);
  marks.renderOrder = 1;
  spray.renderOrder = 2;
  for (const mesh of [spray, marks]) {
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  const transform = new Object3D();
  const color = new Color();
  const normal = new Vector3();
  const direction = new Vector3();
  const spread = new Vector3();
  const floorDirection = new Vector3();
  const ray = new Ray();
  let dropCursor = 0;
  let markCursor = 0;
  let frame = 0;

  function addParticle(point, velocity, mist) {
    const drop = droplets[dropCursor];
    dropCursor = (dropCursor + 1) % capacity;
    drop.position.copy(point).addScaledVector(velocity, vary(0.005, 0.057));
    drop.probe.copy(point);
    drop.velocity.copy(velocity);
    drop.age = 0;
    drop.life = vary(0.11, 0.23);
    drop.width = mist ? vary(0.08, 0.22) : vary(0.016, 0.055);
    drop.length = mist ? vary(0.16, 0.36) : vary(0.12, 0.35);
    drop.opacity = mist ? vary(0.20, 0.45) : vary(0.65, 0.96);
  }

  function stamp(hit, velocity, size) {
    hit.triangle.getNormal(normal);
    transform.position.copy(hit.position).addScaledVector(normal, 0.005 + vary(0, 0.003));
    direction.copy(velocity).projectOnPlane(normal);
    transform.quaternion.setFromUnitVectors(planeNormal, normal);
    if (direction.lengthSq() > 0.05) {
      const x = direction.dot(spread.set(1, 0, 0).applyQuaternion(transform.quaternion));
      const y = direction.dot(spread.set(0, 1, 0).applyQuaternion(transform.quaternion));
      transform.rotateZ(Math.atan2(y, x));
    } else {
      transform.rotateZ(vary(0, Math.PI * 2));
    }
    transform.scale.set(size * vary(1.15, 1.65), size, 1);
    transform.updateMatrix();
    marks.setMatrixAt(markCursor, transform.matrix);
    marks.setColorAt(markCursor, color.setHSL(0.984, 0.79, vary(0.038, 0.074)));
    markLifetimes[markCursor] = 8;
    markOpacity.setX(markCursor, 1);
    marks.count = Math.min(marks.count + 1, markCapacity);
    markCursor = (markCursor + 1) % markCapacity;
    markOpacity.needsUpdate = true;
    marks.instanceMatrix.needsUpdate = marks.instanceColor.needsUpdate = true;
  }

  function updateMarks(dt) {
    let active = false;
    let changed = false;
    for (let i = 0; i < marks.count; i++) {
      if (markLifetimes[i] <= 0) continue;
      const remaining = Math.max(0, markLifetimes[i] - dt);
      markLifetimes[i] = remaining;
      active ||= remaining > 0;
      if (remaining < 2) {
        markOpacity.setX(i, remaining / 2);
        changed = true;
      }
    }
    if (changed) markOpacity.needsUpdate = true;
    if (!active) marks.count = markCursor = 0;
  }

  function paintFloor(point, outward, heavy) {
    floorDirection.set(outward.x, 0, outward.z).normalize();
    ray.direction.set(0, -1, 0);
    for (let i = 0; i < (heavy ? 6 : 4); i++) {
      const side = i * (i % 2 ? -0.14 : 0.14);
      ray.origin.copy(point).addScaledVector(floorDirection, i * 0.24);
      ray.origin.x += floorDirection.z * side;
      ray.origin.z -= floorDirection.x * side;
      const floor = collision.rayIntersect(ray);
      if (!floor || floor.distance > 12 || floor.triangle.getNormal(normal).y < 0.58) continue;
      const size = i === 0 ? (heavy ? 1.08 : 0.72) : vary(0.22, heavy ? 0.52 : 0.40);
      stamp(floor, outward, size);
    }
  }

  function drawSpray() {
    let visible = 0;
    for (const drop of droplets) {
      if (drop.life <= 0) continue;
      const remaining = 1 - drop.age / drop.life;
      direction.copy(drop.velocity).normalize();
      transform.position.copy(drop.position);
      transform.quaternion.setFromUnitVectors(up, direction);
      transform.scale.set(drop.width, drop.length * (0.5 + remaining * 0.5), 1);
      transform.updateMatrix();
      spray.setMatrixAt(visible, transform.matrix);
      opacity.setX(visible++, drop.opacity * remaining);
    }
    spray.count = visible;
    if (visible) spray.instanceMatrix.needsUpdate = opacity.needsUpdate = true;
  }

  return {
    burst(point, outward, heavy) {
      const count = heavy ? 92 : 58;
      for (let i = 0; i < count; i++) {
        const mist = i > count * 0.38;
        direction.copy(outward).multiplyScalar(mist ? vary(1.4, 6.8) : vary(3.5, 10));
        spread.set(vary(-1, 1), vary(-0.9, 1), vary(-1, 1)).multiplyScalar(mist ? 3.3 : 2);
        direction.add(spread);
        addParticle(point, direction, mist);
      }
      paintFloor(point, outward, heavy);
      drawSpray();
    },
    update(dt) {
      updateMarks(dt);
      if (!spray.count) return;
      frame++;
      for (let i = 0; i < capacity; i++) {
        const drop = droplets[i];
        if (drop.life <= 0) continue;
        drop.age += dt;
        if (drop.age >= drop.life) {
          drop.life = 0;
          continue;
        }

        drop.velocity.y -= 8 * dt;
        drop.velocity.multiplyScalar(Math.exp(-4 * dt));
        drop.position.addScaledVector(drop.velocity, dt);
        if ((frame + i) % 2 === 0) {
          ray.origin.copy(drop.probe);
          ray.direction.subVectors(drop.position, drop.probe);
          const distance = ray.direction.length();
          if (distance > 0.0001) {
            ray.direction.multiplyScalar(1 / distance);
            const hit = collision.rayIntersect(ray);
            if (hit && hit.distance <= distance) drop.life = 0;
          }
          drop.probe.copy(drop.position);
        }
      }
      drawSpray();
    },
    clear() {
      for (const drop of droplets) drop.life = 0;
      markLifetimes.fill(0);
      spray.count = marks.count = dropCursor = markCursor = 0;
    },
  };
}
