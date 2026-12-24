// Googie roof and sign pylon. Each builder adds world-space geometry through `add(material, geometry)`.
import * as THREE from 'three';

type Add = (m: THREE.Material, g: THREE.BufferGeometry) => void;
const tf = (g: THREE.BufferGeometry, x: number, y: number, z: number, yaw = 0) =>
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1),
    ),
  );

export function canvasMat(
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D) => void,
  opts: Partial<THREE.MeshStandardMaterialParameters> = {},
) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.8, ...opts });
}

/** Water tower: four splayed legs with cross bracing, a round tank with a lettered band, conical roof, catwalk. */
export function waterTower(
  add: Add,
  m: { steel: THREE.Material; dark: THREE.Material; paint: THREE.Material; band: THREE.Material },
  x: number,
  z: number,
  yaw: number,
) {
  const H = 18,
    R = 5.2,
    tankH = 7;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4,
      bx = Math.cos(a) * 5.5,
      bz = Math.sin(a) * 5.5,
      tx = Math.cos(a) * 3.6,
      tz = Math.sin(a) * 3.6;
    const len = Math.hypot(bx - tx, H, bz - tz);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(tx - bx, H, tz - bz).normalize(),
    );
    const leg = new THREE.CylinderGeometry(0.22, 0.28, len, 8).translate(0, len / 2, 0).applyQuaternion(q);
    add(m.steel, tf(leg, x + bx, 0, z + bz, 0));
  }
  // bracing rings and X braces
  for (const y of [5, 10.5, 15.5]) {
    const r = 5.5 - ((5.5 - 3.6) * y) / H;
    add(
      m.dark,
      tf(new THREE.TorusGeometry((r * 1.414) / 1.414, 0.09, 4, 4).rotateX(Math.PI / 2).rotateY(Math.PI / 4), x, y, z),
    );
  }
  // tank, band with lettering, roof, finial, catwalk + rail
  add(m.paint, tf(new THREE.CylinderGeometry(R, R, tankH, 32), x, H + tankH / 2, z));
  add(m.band, tf(new THREE.CylinderGeometry(R + 0.03, R + 0.03, 2.6, 48, 1, true), x, H + tankH * 0.55, z, yaw));
  add(m.paint, tf(new THREE.ConeGeometry(R + 0.3, 3.2, 32), x, H + tankH + 1.6, z));
  add(m.dark, tf(new THREE.SphereGeometry(0.45, 10, 8), x, H + tankH + 3.3, z));
  add(m.dark, tf(new THREE.CylinderGeometry(R + 1.1, R + 1.1, 0.15, 32), x, H + 0.1, z));
  add(m.steel, tf(new THREE.TorusGeometry(R + 1.05, 0.05, 4, 48).rotateX(Math.PI / 2), x, H + 1.1, z));
  add(m.dark, tf(new THREE.CylinderGeometry(0.5, 0.6, H, 8), x, H / 2, z)); // riser pipe
}
export function towerBandMaterial(text: string) {
  return canvasMat(
    4096,
    256,
    (c) => {
      c.fillStyle = '#f2ecdf';
      c.fillRect(0, 0, 4096, 256);
      c.fillStyle = '#3fb8af';
      c.fillRect(0, 0, 4096, 22);
      c.fillRect(0, 234, 4096, 22);
      c.font = 'bold 128px Arial Black, Arial, sans-serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (const cx of [1024, 1024 + 4096 / 3, 1024 + 8192 / 3]) {
        c.fillStyle = '#e8507a';
        c.fillText(text, cx, 134);
        c.lineWidth = 5;
        c.strokeStyle = '#2a1a10';
        c.strokeText(text, cx, 134);
      }
    },
    { roughness: 0.7 },
  );
}

/**
 * A 1950s car: rounded side profile extruded across its width (bevelled), glass house, chrome bumpers,
 * whitewall wheels. Local frame: length along +z, width along x; returns nothing (adds to the batch).
 */
export function retroCar(
  add: Add,
  m: {
    body: THREE.Material;
    glass: THREE.Material;
    chrome: THREE.Material;
    tyre: THREE.Material;
    white: THREE.Material;
  },
  x: number,
  y: number,
  z: number,
  yaw: number,
  sc = 1,
) {
  const L = 4.8 * sc,
    W = 1.9 * sc;
  const s = new THREE.Shape();
  // side profile in (z, y): front at +L/2
  s.moveTo(-L / 2, 0.35 * sc);
  s.lineTo(-L / 2, 0.85 * sc);
  s.quadraticCurveTo(-L / 2 + 0.1 * sc, 1.0 * sc, -L / 2 + 0.6 * sc, 1.02 * sc);
  s.lineTo(-0.9 * sc, 1.02 * sc);
  s.quadraticCurveTo(-0.55 * sc, 1.55 * sc, 0, 1.56 * sc);
  s.lineTo(0.55 * sc, 1.56 * sc);
  s.quadraticCurveTo(0.95 * sc, 1.5 * sc, 1.15 * sc, 1.05 * sc);
  s.lineTo(L / 2 - 0.5 * sc, 0.98 * sc);
  s.quadraticCurveTo(L / 2, 0.95 * sc, L / 2, 0.7 * sc);
  s.lineTo(L / 2, 0.35 * sc);
  s.closePath();
  const body = new THREE.ExtrudeGeometry(s, {
    depth: W - 0.16 * sc,
    bevelEnabled: true,
    bevelSize: 0.08 * sc,
    bevelThickness: 0.08 * sc,
    bevelSegments: 2,
    curveSegments: 8,
  });
  body.translate(0, 0, -(W - 0.16 * sc) / 2);
  body.rotateY(Math.PI / 2); // profile z->world z, extrude -> x
  add(m.body, tf(body, x, y, z, yaw));
  // glass house (inset, darker)
  const gs = new THREE.Shape();
  gs.moveTo(-0.82 * sc, 1.04 * sc);
  gs.quadraticCurveTo(-0.5 * sc, 1.5 * sc, 0, 1.51 * sc);
  gs.lineTo(0.52 * sc, 1.51 * sc);
  gs.quadraticCurveTo(0.88 * sc, 1.46 * sc, 1.06 * sc, 1.07 * sc);
  gs.closePath();
  const glass = new THREE.ExtrudeGeometry(gs, { depth: W + 0.02 * sc, bevelEnabled: false });
  glass.translate(0, 0, -(W + 0.02 * sc) / 2);
  glass.rotateY(Math.PI / 2);
  add(m.glass, tf(glass, x, y, z, yaw));
  // bumpers, wheels with whitewalls
  for (const zz of [L / 2 + 0.05 * sc, -L / 2 - 0.05 * sc])
    add(
      m.chrome,
      tf(new THREE.BoxGeometry(W + 0.1 * sc, 0.18 * sc, 0.14 * sc).translate(0, 0.42 * sc, zz), x, y, z, yaw),
    );
  for (const zz of [L * 0.31, -L * 0.31])
    for (const xx of [W / 2 - 0.05 * sc, -W / 2 + 0.05 * sc]) {
      add(
        m.tyre,
        tf(
          new THREE.CylinderGeometry(0.36 * sc, 0.36 * sc, 0.26 * sc, 16)
            .rotateZ(Math.PI / 2)
            .translate(xx, 0.36 * sc, zz),
          x,
          y,
          z,
          yaw,
        ),
      );
      add(
        m.white,
        tf(
          new THREE.CylinderGeometry(0.22 * sc, 0.22 * sc, 0.28 * sc, 14)
            .rotateZ(Math.PI / 2)
            .translate(xx, 0.36 * sc, zz),
          x,
          y,
          z,
          yaw,
        ),
      );
    }
}

/** Googie boomerang roof: an upswept folded slab over a building, local +z along the road. */
export function googieRoof(
  add: Add,
  mat: THREE.Material,
  trim: THREE.Material,
  x: number,
  y: number,
  z: number,
  yaw: number,
  len: number,
  depth: number,
) {
  const s = new THREE.Shape();
  s.moveTo(-depth / 2 - 1.5, 1.8);
  s.lineTo(0, 0);
  s.lineTo(depth / 2 + 2.2, 2.6);
  s.lineTo(depth / 2 + 2.2, 2.95);
  s.lineTo(0, 0.35);
  s.lineTo(-depth / 2 - 1.5, 2.15);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
  g.translate(0, 0, -len / 2);
  // profile is in (lateral, y); extrusion along z = along the road
  add(mat, tf(g, x, y, z, yaw));
  const edge = new THREE.BoxGeometry(0.25, 0.25, len + 0.2).translate(depth / 2 + 2.2, 2.95, 0);
  add(trim, tf(edge, x, y, z, yaw));
}
