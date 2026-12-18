import {
  BufferGeometry, Float32BufferAttribute, Matrix4, Plane, Quaternion, Vector2, Vector3,
  UnsignedByteType,
} from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

const floorMaterial = 'TextureMaterial_6';
const shader = {
  uniforms: {
    ...Reflector.ReflectorShader.uniforms,
    floorAtlas: { value: null },
    clipAtlas: { value: false },
    texel: { value: new Vector2(1 / 512, 1 / 512) },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 reflectionUV;
    varying vec2 floorUV;
    varying vec3 viewPosition;
    varying vec3 viewNormal;

    void main() {
      vec4 view = modelViewMatrix * vec4(position, 1.0);
      reflectionUV = textureMatrix * vec4(position, 1.0);
      floorUV = uv;
      viewPosition = -view.xyz;
      viewNormal = normalMatrix * vec3(0.0, 0.0, 1.0);
      gl_Position = projectionMatrix * view;
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform sampler2D floorAtlas;
    uniform bool clipAtlas;
    uniform vec2 texel;
    varying vec4 reflectionUV;
    varying vec2 floorUV;
    varying vec3 viewPosition;
    varying vec3 viewNormal;

    void main() {
      if (clipAtlas && texture2D(floorAtlas, floorUV).a < 0.5) discard;
      vec2 uv = reflectionUV.xy / reflectionUV.w;
      vec2 edge = min(uv, 1.0 - uv);
      float border = smoothstep(0.0, 0.035, min(edge.x, edge.y));
      float grazing = 1.0 - max(dot(normalize(viewNormal), normalize(viewPosition)), 0.0);
      float distanceFade = 1.0 - smoothstep(12.0, 28.0, length(viewPosition));
      vec2 blur = texel * 2.2;
      vec3 reflected = texture2D(tDiffuse, uv).rgb * 0.4;
      reflected += texture2D(tDiffuse, uv + vec2(blur.x, 0.0)).rgb * 0.15;
      reflected += texture2D(tDiffuse, uv - vec2(blur.x, 0.0)).rgb * 0.15;
      reflected += texture2D(tDiffuse, uv + vec2(0.0, blur.y)).rgb * 0.15;
      reflected += texture2D(tDiffuse, uv - vec2(0.0, blur.y)).rgb * 0.15;
      gl_FragColor = vec4(reflected, (0.06 + 0.24 * grazing * grazing) * border * distanceFade);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `,
};

export function addSubwayReflection(root, model, floorsAt) {
  const samples = [[19, -33, 3.21], [24, -33, 3.27], [19, -43, 3.21]].map(([x, z, y]) =>
    floorsAt(x, z).find(point => Math.abs(point.y - y) < 0.08));
  if (samples.some(point => !point)) return;

  const [origin, east, north] = samples;
  const plane = new Plane().setFromCoplanarPoints(origin, east, north);
  const rotation = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), plane.normal);
  const surfacePosition = origin.clone().addScaledVector(plane.normal, 0.003);
  const toLocal = new Matrix4().compose(surfacePosition, rotation, new Vector3(1, 1, 1)).invert();
  const points = [];
  const uvs = [];
  const triangle = [new Vector3(), new Vector3(), new Vector3()];
  const cross = new Vector3();
  const edge = new Vector3();
  const texcoord = new Vector2();
  let atlas;
  model.traverse(mesh => {
    if (!mesh.isMesh || mesh.material.name !== floorMaterial) return;
    const { index, attributes: { position, uv } } = mesh.geometry;
    if (!uv) return;
    atlas = mesh.material.map;
    atlas?.updateMatrix();
    const count = index?.count ?? position.count;
    for (let offset = 0; offset < count; offset += 3) {
      const ids = index ? [index.getX(offset), index.getX(offset + 1), index.getX(offset + 2)] :
        [offset, offset + 1, offset + 2];
      for (let i = 0; i < 3; i++) {
        triangle[i].fromBufferAttribute(position, ids[i]).applyMatrix4(mesh.matrixWorld);
      }
      if (triangle.some(point => Math.abs(plane.distanceToPoint(point)) > 0.035)) continue;
      cross.subVectors(triangle[1], triangle[0]).cross(edge.subVectors(triangle[2], triangle[0]));
      if (cross.y <= 0 || cross.y < cross.length() * 0.98) continue;

      for (let i = 0; i < 3; i++) {
        triangle[i].addScaledVector(plane.normal, 0.003).applyMatrix4(toLocal);
        points.push(triangle[i].x, triangle[i].y, triangle[i].z);
        texcoord.fromBufferAttribute(uv, ids[i]);
        if (atlas) texcoord.applyMatrix3(atlas.matrix);
        uvs.push(texcoord.x, texcoord.y);
      }
    }
  });
  if (!points.length) return;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  const reflector = new Reflector(geometry, { shader, multisample: 0, clipBias: 0.001 });
  reflector.name = 'Subway concourse reflection';
  reflector.position.copy(surfacePosition);
  reflector.quaternion.copy(rotation);
  reflector.material.transparent = true;
  reflector.material.depthWrite = false;
  reflector.material.uniforms.floorAtlas.value = atlas ?? null;
  reflector.material.uniforms.clipAtlas.value = Boolean(atlas);
  reflector.renderOrder = 0;
  root.add(reflector);

  return {
    setQuality(renderer, size) {
      const target = reflector.getRenderTarget();
      if (!renderer.extensions.has('EXT_color_buffer_float') && target.texture.type !== UnsignedByteType) {
        target.dispose();
        target.texture.type = UnsignedByteType;
      }
      target.setSize(size, size);
      reflector.material.uniforms.texel.value.setScalar(1 / size);
    },
  };
}
