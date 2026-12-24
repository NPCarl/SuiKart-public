import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildCoralCity } from './tracks/coralCity/index.ts';
import * as L from './tracks/coralCity/layout.ts';
import './coralCityPreview.css';

// Standalone, non-playable art review harness for Coral City Circuit.
const viewport = document.querySelector<HTMLDivElement>('#preview-render')!;
const status = document.querySelector<HTMLElement>('#stage-status')!;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, 1, 0.1, 1700);
const AUTO = new URLSearchParams(location.search).has('auto');
const renderer = new THREE.WebGLRenderer({
  antialias: !AUTO,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: AUTO,
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.localClippingEnabled = true;
const mobile = matchMedia('(pointer: coarse)').matches;
renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 1.7));
viewport.appendChild(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxDistance = 1200;

const stats = L.layoutStats();
const statEls = document.querySelectorAll('.preview-stats strong');
statEls[0].innerHTML = Math.round(stats.length).toLocaleString() + '<span>m</span>';
statEls[1].innerHTML = Math.round(stats.minWidth) + '–' + Math.round(stats.maxWidth) + '<span>m</span>';

// ---- UI ----
const panel = document.createElement('section');
panel.innerHTML = `
 <h2>CAMERA</h2>
 <div class="model-choices">
  <button type="button" data-mode="drive" class="selected">Chase drive-through</button>
  <button type="button" data-mode="orbit">Free orbit</button>
  <button type="button" id="cc-play">Pause</button>
  <button type="button" data-mode="overview">Overview</button>
 </div>
 <label class="section-help" style="display:block;margin-top:12px">Lap position
  <input id="cc-pos" type="range" min="0" max="1000" value="0" style="display:block;width:100%;min-height:44px"></label>
 <p id="cc-readout" class="section-help"></p>
 <h2>SECTIONS</h2>
 <div class="model-choices" id="cc-sections"></div>`;
document.querySelector('.preview-stats')!.after(panel);
const secBox = panel.querySelector('#cc-sections')!;
for (const sec of L.SECTIONS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = sec.title;
  b.onclick = () => {
    setMode('drive');
    s = sec.s0 + 5;
  };
  secBox.appendChild(b);
}
document.querySelector('#model-choices')?.previousElementSibling?.remove();
document.querySelector('#model-choices')?.previousElementSibling?.remove();
document.querySelector('#model-choices')?.remove();

type Mode = 'drive' | 'orbit' | 'overview';
let mode: Mode = 'drive',
  playing = true,
  s = L.START_S - 30,
  lateral = 0,
  simT = 0;
function setMode(mm: Mode) {
  mode = mm;
  controls.enabled = mm !== 'drive';
  panel
    .querySelectorAll<HTMLButtonElement>('[data-mode]')
    .forEach((b) => b.classList.toggle('selected', b.dataset.mode === mm));
  if (mm === 'overview') {
    camera.position.set(-60, 650, 760);
    controls.target.set(-60, 0, 220);
  }
  if (mm === 'orbit') {
    const p = L.pointAt(s, 0);
    controls.target.set(p.x, p.y, p.z);
    camera.position.set(p.x + 40, p.y + 30, p.z + 40);
  }
}
panel
  .querySelectorAll<HTMLButtonElement>('[data-mode]')
  .forEach((b) => (b.onclick = () => setMode(b.dataset.mode as Mode)));
const playBtn = panel.querySelector<HTMLButtonElement>('#cc-play')!;
playBtn.onclick = () => {
  playing = !playing;
  playBtn.textContent = playing ? 'Pause' : 'Play';
};
const pos = panel.querySelector<HTMLInputElement>('#cc-pos')!;
pos.oninput = () => {
  s = (Number(pos.value) / 1000) * L.LENGTH;
  setMode('drive');
};
const readout = panel.querySelector<HTMLElement>('#cc-readout')!;

// ---- kart stand-in for the chase view ----
const kart = new THREE.Group();
scene.add(kart);
new GLTFLoader()
  .loadAsync(import.meta.env.BASE_URL + 'models/pearl-cruiser.glb')
  .then((g) => {
    const v = g.scene;
    v.rotation.y = Math.PI / 2;
    v.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(v),
      sz = b.getSize(new THREE.Vector3());
    const k = Math.min(2.9 / sz.x, 3.4 / sz.z, 2.9 / sz.y);
    v.scale.setScalar(k);
    const c = b.getCenter(new THREE.Vector3());
    v.position.set(-c.x * k, -b.min.y * k, -c.z * k);
    kart.add(v);
  })
  .catch(() => {});

// ---- chase camera (matches main game: 6.15 back, 4.55 up, look-ahead 5.8) ----
const camPos = new THREE.Vector3();
let camInit = false;
function chase(dt: number) {
  const rl = L.racingLineAt(s);
  lateral = rl.lateral;
  const p = L.pointAt(s, lateral);
  const ahead = L.pointAt(s + 2, L.racingLineAt(s + 2).lateral);
  const yaw = Math.atan2(ahead.x - p.x, ahead.z - p.z);
  kart.position.set(p.x, p.y, p.z);
  kart.rotation.set(-Math.atan(L.gradeAt(s)) * 1, yaw, 0, 'YXZ');
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const target = new THREE.Vector3(p.x, p.y + 4.55, p.z).addScaledVector(fwd, -6.15);
  if (!camInit || dt > 0.5) {
    camPos.copy(target);
    camInit = true;
  }
  camPos.lerp(target, 1 - Math.exp(-5 * dt));
  camera.position.copy(camPos);
  const look = new THREE.Vector3(p.x, p.y + 1.35, p.z).addScaledVector(fwd, 5.8);
  camera.lookAt(look);
  return rl.speed;
}

function resize() {
  const w = Math.max(1, viewport.clientWidth),
    h = Math.max(1, viewport.clientHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

status.textContent = 'Building Coral City…';
const world = await buildCoralCity(renderer);
world.applyToScene(scene);
scene.add(world.group);
status.textContent =
  'LIVE 3D · ' +
  Math.round(stats.length) +
  ' m · est. lap ' +
  stats.estimatedLapSeconds.toFixed(0) +
  ' s' +
  (world.overrides.length ? ' · GLB: ' + world.overrides.join(', ') : ' · procedural stand-ins');
setMode('drive');

let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  simT += dt;
  if (mode === 'drive') {
    const v = chase(dt);
    if (playing) s = L.wrapS(s + v * dt);
    pos.value = String(Math.round((L.wrapS(s) / L.LENGTH) * 1000));
    readout.textContent = `${L.sectionAt(s).title} · ${Math.round(L.wrapS(s))} m · ${Math.round(v * 3.6)} km/h · elev ${L.elevationAt(s).toFixed(1)} m`;
  } else controls.update();
  world.update(simT, camera);
  renderer.render(scene, camera);
}
if (!AUTO) requestAnimationFrame(frame);

// ---- automation hooks (headless screenshots / perf) ----
(window as unknown as Record<string, unknown>).__coral = {
  ready: true,
  /** place the chase camera at s (warm, no smoothing) */
  drive(at: number, time = 10) {
    setMode('drive');
    playing = false;
    s = L.wrapS(at);
    simT = time;
    camInit = false;
    chase(1);
    world.update(simT, camera);
    renderer.render(scene, camera);
    return renderer.info.render;
  },
  view(px: number, py: number, pz: number, tx: number, ty: number, tz: number) {
    setMode('orbit');
    camera.position.set(px, py, pz);
    controls.target.set(tx, ty, tz);
    controls.update();
    world.update(simT, camera);
    renderer.render(scene, camera);
    return renderer.info.render;
  },
  breakdown() {
    const rows: Record<string, number> = {};
    const fr = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    world.group.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.frustumCulled && !fr.intersectsObject(m)) return;
      rows['#calls'] = (rows['#calls'] || 0) + 1;
      const g = m.geometry;
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const n = (m as unknown as THREE.InstancedMesh).isInstancedMesh ? (m as unknown as THREE.InstancedMesh).count : 1;
      let key = m.name || '';
      let p: THREE.Object3D | null = m.parent;
      while (!key && p) {
        key = p.name;
        p = p.parent;
      }
      rows[key || '?'] = (rows[key || '?'] || 0) + tris * n;
    });
    return rows;
  },
  shot() {
    return renderer.domElement.toDataURL('image/jpeg', 0.8);
  },
  info() {
    return {
      ...renderer.info.render,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      programs: renderer.info.programs?.length,
    };
  },
  stats,
  sections: L.SECTIONS.map((x) => ({ id: x.id, s0: x.s0, s1: x.s1 })),
};
