import * as THREE from 'three';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const tileSize = 256;
const atlasRows = 4;

function makeStreetAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = tileSize * 4;
  canvas.height = tileSize * atlasRows;
  const ctx = canvas.getContext('2d');
  const random = THREE.MathUtils.seededRandom;
  random(42);

  function tile(index, paint) {
    ctx.save();
    ctx.translate(index % 4 * tileSize, Math.floor(index / 4) * tileSize);
    ctx.beginPath();
    ctx.rect(4, 4, 248, 248);
    ctx.clip();
    paint();
    ctx.restore();
  }

  function sign(index, background, foreground, name, caption) {
    tile(index, () => {
      ctx.fillStyle = background;
      ctx.fillRect(12, 55, 232, 146);
      ctx.strokeStyle = foreground;
      ctx.lineWidth = 3;
      ctx.strokeRect(18, 61, 220, 134);
      ctx.fillStyle = foreground;
      ctx.textAlign = 'center';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(name, 128, 116, 205);
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(caption, 128, 153, 192);
      for (const x of [25, 231]) {
        for (const y of [69, 187]) {
          ctx.fillStyle = '#514e43';
          ctx.fillRect(x - 2, y - 2, 4, 4);
        }
      }
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 190; i++) {
        const x = 12 + random() * 232;
        const y = 55 + random() * 146;
        ctx.fillRect(x, y, 1 + random() * 9, 1 + random() * 2);
      }
    });
  }

  sign(0, '#c99d49', '#312b22', 'BAY 04', 'MUNICIPAL STORES');
  sign(1, '#487977', '#eee0bd', 'RECEIVING', 'KEEP THIS LANE CLEAR');
  sign(2, '#a44b36', '#f5dba8', 'ACCESS', 'SERVICE ENTRANCE');
  sign(3, '#cab889', '#31504b', 'NORTH YARD', 'VEHICLES ONLY');

  tile(4, () => {
    ctx.fillStyle = '#57574c';
    ctx.beginPath();
    ctx.moveTo(21, 89);
    for (const [x, y] of [[72, 59], [169, 63], [231, 94], [223, 160], [188, 185], [104, 178], [27, 164]]) {
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.clip();
    for (let i = 0; i < 3600; i++) {
      ctx.fillStyle = i % 3 ? '#7c776377' : '#302d2777';
      ctx.fillRect(random() * 256, random() * 256, 1 + random() * 4, 1 + random() * 3);
    }
  });

  tile(5, () => {
    for (let i = 0; i < 5500; i++) {
      const x = 12 + random() * 232;
      const y = 20 + random() * 212;
      const weight = Math.max(0, 1 - Math.hypot((x - 128) / 118, (y - 141) / 100));
      if (random() > weight) continue;
      ctx.fillStyle = i % 3 === 0 ? '#b4aa88aa' : '#4a4938aa';
      ctx.fillRect(x, y, 1 + random() * 6, 2 + random() * 17);
    }
  });

  tile(6, () => {
    for (let i = 0; i < 48; i++) {
      ctx.save();
      ctx.translate(22 + random() * 212, 22 + random() * 212);
      ctx.rotate(random() * Math.PI * 2);
      ctx.fillStyle = ['#b59458', '#494a31', '#aa7349', '#cec1a2'][i % 4];
      ctx.beginPath();
      ctx.ellipse(0, 0, 2 + random() * 7, 1 + random() * 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });

  tile(7, () => {
    ctx.translate(128, 128);
    ctx.rotate(-0.28);
    ctx.fillStyle = '#ded1ac';
    ctx.fillRect(-57, -31, 114, 62);
    ctx.fillStyle = '#537975';
    ctx.fillRect(-51, -25, 52, 50);
    ctx.fillStyle = '#736958';
    for (let y = -19; y < 24; y += 10) ctx.fillRect(9, y, 39, 2);
    ctx.strokeStyle = '#918368';
    ctx.strokeRect(-57, -31, 114, 62);
  });

  for (const [index, paint, chip] of [[8, '#bc9347', '#e3bb67'], [9, '#4c7977', '#95a7a0']]) {
    tile(index, () => {
      ctx.fillStyle = paint;
      ctx.fillRect(15, 27, 226, 202);
      for (let i = 0; i < 3300; i++) {
        ctx.fillStyle = i % 3 === 0 ? chip : '#3e392729';
        ctx.fillRect(15 + random() * 222, 27 + random() * 198, 1 + random() * 5, 1 + random() * 8);
      }
      ctx.fillStyle = '#4f473c70';
      ctx.fillRect(15, 207, 226, 22);
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 480; i++) {
        ctx.fillRect(15 + random() * 226, 27 + random() * 202, 1 + random() * 10, 1 + random() * 9);
      }
    });
  }

  tile(10, () => {
    ctx.fillStyle = '#574a38';
    ctx.fillRect(34, 61, 188, 134);
    ctx.fillStyle = '#282822';
    ctx.fillRect(41, 68, 174, 120);
    ctx.fillStyle = '#80796a';
    for (let x = 46; x <= 210; x += 14) ctx.fillRect(x, 70, 5, 116);
    for (const y of [83, 127, 171]) ctx.fillRect(42, y, 173, 4);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function addStreetDetail(city, ground, walls, groundAt) {
  const decals = [];
  const ray = new THREE.Raycaster();
  const projector = new THREE.Object3D();

  function project(mesh, point, normal, index, width, height, depth = 0.12) {
    projector.position.copy(point);
    projector.lookAt(point.clone().add(normal));
    const geometry = new DecalGeometry(mesh, point, projector.rotation, new THREE.Vector3(width, height, depth));
    const uv = geometry.getAttribute('uv');
    if (!uv.count) {
      geometry.dispose();
      return;
    }
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (index % 4 + uv.getX(i)) / 4, (atlasRows - 1 - Math.floor(index / 4) + uv.getY(i)) / atlasRows);
    }
    decals.push(geometry);
  }

  const facades = [[13, -1], [5, -1], [-3, 1], [-10, 1]];
  for (const [index, [z, side]] of facades.entries()) {
    const origin = groundAt(-9, z).clone().add(new THREE.Vector3(0, 1.55, 0));
    ray.set(origin, new THREE.Vector3(side, 0, 0));
    const wall = ray.intersectObjects(walls, false).find(hit =>
      hit.distance > 1 && hit.distance < 33 && hit.normal && Math.abs(hit.normal.y) < 0.2);
    if (wall) {
      const normal = wall.normal.clone().transformDirection(wall.object.matrixWorld);
      const paint = wall.point.clone().addScaledVector(normal, 0.004);
      if (index > 0) project(wall.object, paint, normal, 8 + index % 2, 3.3, 2.45);
      project(wall.object, wall.point, normal, index, 2.3, 1.65);
      const foot = wall.point.clone();
      foot.y = groundAt(origin.x, z).y + 0.4;
      project(wall.object, foot, normal, 5, 3.2, 1.1);
    }
  }

  const up = new THREE.Vector3(0, 1, 0);
  for (const [x, z, tile, size] of [
    [-8, 12, 4, 3.5], [-6, 4, 4, 2.4], [-10, -4, 4, 2.8],
    [-12.6, 15, 6, 2.7], [-5.3, 13, 6, 2], [-13.2, 7, 6, 2.5],
    [-12, -6, 6, 2.6], [-5.2, -8, 6, 2.3], [-11.9, 13.8, 7, 0.48],
    [-8.2, 9.5, 7, 0.4], [-10.7, -1.2, 7, 0.53], [-12.2, -9, 7, 0.4],
    [-12.5, 11, 10, 0.82], [-5.5, -6, 10, 0.82],
  ]) {
    project(ground, groundAt(x, z), up, tile, size, size, size * 0.55);
  }

  if (!decals.length) return;
  const geometry = mergeGeometries(decals);
  for (const decal of decals) decal.dispose();
  const material = new THREE.MeshStandardMaterial({
    map: makeStreetAtlas(), alphaTest: 0.34, roughness: 0.95,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const detail = new THREE.Mesh(geometry, material);
  detail.name = 'Street detail decals';
  detail.receiveShadow = true;
  detail.renderOrder = 1;
  city.add(detail);
}
