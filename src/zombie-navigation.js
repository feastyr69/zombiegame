import { Ray, Vector3 } from 'three';
import { Capsule } from 'three/addons/math/Capsule.js';

const gridSize = 1;
const radius = 0.39;
const height = 1.95;
const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const roofRoutes = [
  [-16.75, -12.25, -13.5, -12.25], [-15.25, 7.25, -12, 7.25],
  [-4, -11.5, -4, -14.75], [-4, 13.25, -4, 16.5], [-3.25, 2, -6.5, 2],
  [-1.75, 20, -5, 20], [2.75, -12.25, 2.75, -15.5], [3.5, 2, 3.5, 5.25],
  [8, -3.25, 11.25, -3.25], [8, 8.75, 11.25, 8.75], [17, 10.25, 13.75, 10.25],
];

export function dropPosition(out, lane, t) {
  out.lerpVectors(lane.lip, lane.street, t);
  out.y = lane.lip.y + (lane.street.y - lane.lip.y) * t * t + 2.9 * t * (1 - t);
  return out;
}

export function createZombieNavigation(city) {
  const capsule = new Capsule(new Vector3(), new Vector3(), radius);
  const sample = new Vector3();
  const ray = new Ray();
  const width = Math.floor((city.bounds.right - city.bounds.left) / gridSize) + 1;
  const depth = Math.floor((city.bounds.front - city.bounds.back) / gridSize) + 1;

  function clear(position, bodyHeight = height) {
    capsule.start.copy(position).y += radius + 0.04;
    capsule.end.copy(position).y += Math.max(radius, bodyHeight - radius) + 0.04;
    const hit = city.collision.capsuleIntersect(capsule);
    return !hit || (hit.normal.y > 0.72 && hit.depth < 0.12);
  }

  function ground(x, z) {
    try { return city.groundAt(x, z); } catch { return undefined; }
  }

  function occluded(from, to, margin = 0.08) {
    ray.origin.copy(from);
    ray.direction.subVectors(to, from);
    const length = ray.direction.length();
    if (length <= margin) return false;
    ray.direction.multiplyScalar(1 / length);
    const hit = city.collision.rayIntersect(ray);
    return Boolean(hit && hit.distance < length - margin);
  }

  const nodes = new Array(width * depth);
  for (let row = 0; row < depth; row++) {
    for (let column = 0; column < width; column++) {
      const point = ground(city.bounds.left + column * gridSize, city.bounds.back + row * gridSize);
      if (point && clear(point)) {
        nodes[row * width + column] = { column, row, point, links: [], reachable: false };
      }
    }
  }

  function at(x, z) {
    return x < 0 || x >= width || z < 0 || z >= depth ? undefined : nodes[z * width + x];
  }

  function nearest(position, maxDistance = 4, reachable = true) {
    const column = Math.round((position.x - city.bounds.left) / gridSize);
    const row = Math.round((position.z - city.bounds.back) / gridSize);
    const cells = Math.ceil(maxDistance / gridSize);
    let best;
    let distance = maxDistance ** 2;
    for (let z = row - cells; z <= row + cells; z++) {
      for (let x = column - cells; x <= column + cells; x++) {
        const node = at(x, z);
        if (!node || (reachable && !node.reachable)) continue;
        const next = node.point.distanceToSquared(position);
        if (next < distance) {
          best = node;
          distance = next;
        }
      }
    }
    return best;
  }

  function link(from, to) {
    if (!to || Math.abs(from.point.y - to.point.y) > 0.4) return;
    sample.lerpVectors(from.point, to.point, 0.5);
    if (clear(sample)) from.links.push(to);
  }

  for (const node of nodes) {
    if (!node) continue;
    for (const [dx, dz] of directions) link(node, at(node.column + dx, node.row + dz));
  }

  const start = nearest(city.survivalSpawn, 4, false);
  if (!start) throw new Error('The city spawn has no walkable route.');
  start.reachable = true;
  const connected = [start];
  for (const node of connected) {
    for (const next of node.links) {
      if (next.reachable) continue;
      next.reachable = true;
      connected.push(next);
    }
  }

  const lanes = [];
  for (const [x, z, tx, tz] of roofRoutes) {
    const lip = city.roofAt(x, z);
    const street = ground(tx, tz);
    if (!lip || !street || lip.y - street.y < 2.5 || !nearest(street, 1.7)) continue;
    const inward = new Vector3(x - tx, 0, z - tz).normalize();
    const runway = [lip];
    for (let distance = 0.25; distance <= 10; distance += 0.25) {
      const roof = city.roofAt(x + inward.x * distance, z + inward.z * distance);
      if (!roof || Math.abs(roof.y - runway.at(-1).y) > 0.1 || !clear(roof, 2.28)) break;
      runway.push(roof);
    }
    const middle = Math.min(16, Math.max(10, Math.floor(runway.length / 2)));
    const staging = runway[middle];
    if (!staging) continue;
    const lane = { lip, street, staging, runway: runway.slice(0, middle + 1) };
    let usable = true;
    for (let step = 0; step <= 16; step++) {
      if (clear(dropPosition(sample, lane, step / 16))) continue;
      usable = false;
      break;
    }
    if (usable) lanes.push(lane);
  }

  if (lanes.length < 4) throw new Error('Could not verify enough rooftop drops in the city.');

  return {
    lanes, occluded, ground, clear, nearest,
    canWalk(from, to, bodyHeight) {
      const length = from.distanceTo(to);
      const steps = Math.ceil(length / 0.55);
      for (let i = 1; i <= steps; i++) {
        sample.lerpVectors(from, to, i / steps);
        if (!clear(sample, bodyHeight)) return false;
      }
      return true;
    },
    route(from, to) {
      const start = nearest(from);
      const end = nearest(to);
      if (!start || !end || start === end) return [];
      const open = new Set([start]);
      const visited = new Map([[start, { cost: 0, best: start.point.distanceTo(end.point) }]]);
      while (open.size) {
        let node;
        for (const candidate of open) {
          if (!node || visited.get(candidate).best < visited.get(node).best) node = candidate;
        }
        if (node === end) {
          const route = [];
          while (node !== start) {
            route.push(node.point);
            node = visited.get(node).previous;
          }
          return route.reverse();
        }
        open.delete(node);
        const { cost } = visited.get(node);
        for (const next of node.links) {
          const nextCost = cost + node.point.distanceTo(next.point);
          if (visited.has(next) && visited.get(next).cost <= nextCost) continue;
          visited.set(next, { cost: nextCost, best: nextCost + next.point.distanceTo(end.point), previous: node });
          open.add(next);
        }
      }
      return [];
    },
  };
}
