import { DirectionalLight, HemisphereLight, MathUtils, Quaternion, Ray, Vector3 } from 'three';

export function createSubwayWeaponLighting(camera, key) {
  const fill = new DirectionalLight();
  fill.target = key.target;
  const ambient = new HemisphereLight();
  for (const light of [fill, ambient]) {
    light.layers.mask = camera.layers.mask;
    light.visible = false;
    camera.add(light);
  }

  const sources = [];
  const point = new Vector3();
  const direction = new Vector3();
  const inverseView = new Quaternion();
  const ray = new Ray();
  let collision;
  let primary;

  function obstructed(from, to) {
    ray.origin.copy(from);
    ray.direction.subVectors(to, from);
    const distance = ray.direction.length();
    if (distance < 0.08) return false;
    ray.direction.multiplyScalar(1 / distance);
    const hit = collision.rayIntersect(ray);
    return hit && hit.distance < distance - 0.08;
  }

  function place(light, source) {
    light.visible = Boolean(source);
    if (!source) return;
    direction.subVectors(source.position, point).normalize().applyQuaternion(inverseView);
    light.position.copy(key.target.position).addScaledVector(direction, 2.2);
    light.color.copy(source.light.color);
    // Compress the peak under a nearby lamp to suit the first-person render.
    light.intensity = 2.8 * (1 - Math.exp(-source.level * 0.16));
  }

  return {
    setMap(map) {
      sources.length = 0;
      primary = undefined;
      collision = map.indoor ? map.collision : undefined;
      fill.visible = ambient.visible = false;
      if (!collision) return;

      map.root.traverse(light => {
        if (light.isHemisphereLight) {
          ambient.color.copy(light.color);
          ambient.groundColor.copy(light.groundColor);
          ambient.intensity = light.intensity * 0.65;
          ambient.visible = true;
        }
        if (!light.isSpotLight) return;
        const position = light.getWorldPosition(new Vector3());
        const axis = light.target.getWorldPosition(new Vector3()).sub(position).normalize();
        sources.push({ light, position, axis, outer: Math.cos(light.angle),
          inner: Math.cos(light.angle * (1 - light.penumbra)), level: 0 });
      });
    },

    update() {
      point.copy(key.target.position).applyQuaternion(camera.quaternion).add(camera.position);
      // The view model can extend past a wall. Sample the light on the player's side.
      if (obstructed(camera.position, point)) point.copy(camera.position);
      inverseView.copy(camera.quaternion).invert();
      for (const source of sources) {
        const { light, position, axis, outer, inner } = source;
        direction.subVectors(point, position);
        const distance = direction.length();
        const cone = MathUtils.smoothstep(direction.dot(axis) / Math.max(distance, 0.001), outer, inner);
        const cutoff = Math.max(1 - (distance / light.distance) ** 4, 0);
        const level = cone * cutoff * cutoff * light.intensity / Math.max(distance ** 2, 0.25);
        source.level = level > 0.04 && !obstructed(point, position) ? level : 0;
      }
      sources.sort((a, b) => b.level - a.level);
      const strongest = sources[0]?.level ? sources[0] : undefined;
      // Avoid swapping the self-shadow direction at every step between adjacent fixtures.
      if (!primary?.level || !strongest || strongest.level > primary.level * 1.15) primary = strongest;
      place(key, primary);
      place(fill, sources.find(source => source !== primary && source.level > 0));
    },
  };
}
