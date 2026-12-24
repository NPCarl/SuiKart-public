// Review page for the roadside billboards: every mount and style beside a strip of road,
// by day and by night, with the draw calls and triangles they cost. Not part of the game.
//   /tools/billboard-preview.html            orbit freely
//   ?night  ?view=0..4  ?pos=x,y,z&look=x,y,z  ?auto     for scripted screenshots (auto keeps the drawing buffer)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BillboardSet, type BillboardSpec } from './tracks/shared/billboard.ts';

const params = new URLSearchParams(location.search),
  AUTO = params.has('auto');
const host = document.querySelector<HTMLDivElement>('#view')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: AUTO });
// the game's own output settings (src/main.ts), so colours here are the colours in a race
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.24;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
host.appendChild(renderer.domElement);
const scene = new THREE.Scene(),
  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 900);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.497;
controls.maxDistance = 400;

// A straight road along x with verges, so the billboards are seen the way a kart sees them.
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2),
  new THREE.MeshLambertMaterial({ color: 0x6f8f5a }),
);
const road = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 16).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
  new THREE.MeshLambertMaterial({ color: 0x3a3f45 }),
);
const stripes = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 0.3).rotateX(-Math.PI / 2).translate(0, 0.04, 0),
  new THREE.MeshLambertMaterial({ color: 0xe9e4c8 }),
);
const kart = new THREE.Mesh(
  new THREE.BoxGeometry(2.2, 1, 1.3).translate(0, 0.5, 0),
  new THREE.MeshLambertMaterial({ color: 0xe8507a }),
); // kart-sized box for scale
kart.position.set(-52, 0, 3);
scene.add(ground, road, stripes, kart);
const hemi = new THREE.HemisphereLight(0xffffff, 0x5a6a4a, 1.2),
  sun = new THREE.DirectionalLight(0xfff0d8, 2.2);
sun.position.set(-120, 160, 140);
scene.add(hemi, sun);

// Left of the road (z < 0) facing it and angled towards oncoming karts, as on a real roadside.
const L = (x: number, spec: Partial<BillboardSpec> & { poster: string }): BillboardSpec => ({
  x,
  z: -17,
  yaw: -0.3,
  ...spec,
});
const SPECS: BillboardSpec[] = [
  L(-30, { poster: 'suikart' }),
  L(-5, { poster: 'sponsor-a', mount: 'left', style: 'dark', trim: 0x1f6fd0 }),
  L(22, { poster: 'suikart', posterBack: 'sponsor-b', mount: 'right' }),
  L(46, { poster: 'sponsor-c', mount: 'twin', style: 'wood', width: 10, clearance: 4.5 }),
  { x: 74, z: 19, yaw: Math.PI + 0.3, poster: 'sponsor-b', width: 16, clearance: 8 },
  {
    x: -70,
    z: 21,
    yaw: Math.PI - 0.3,
    poster: 'suikart',
    posterBack: 'suikart',
    mount: 'twin',
    style: 'steel',
    width: 8,
    clearance: 5,
  },
];
const ads = new BillboardSet({ renderer, mobile: matchMedia('(pointer: coarse)').matches });
for (const sp of SPECS) ads.add(sp);
scene.add(ads.build());

const VIEWS: Array<{ name: string; pos: [number, number, number]; look: [number, number, number] }> = [
  { name: 'Kart view', pos: [-62, 2.4, 3], look: [-22, 8, -14] },
  { name: 'Line-up', pos: [10, 14, 62], look: [10, 8, -17] },
  { name: 'Close', pos: [-24, 9, -2], look: [-31, 9.5, -17] },
  { name: 'Back', pos: [-18, 7, -42], look: [-5, 9, -17] },
  { name: 'Two-sided', pos: [34, 5, 8], look: [22, 10, -18] },
];
function setView(i: number) {
  const v = VIEWS[i] ?? VIEWS[0];
  camera.position.set(...v.pos);
  controls.target.set(...v.look);
  controls.update();
}
const viewBox = document.querySelector('#views')!;
VIEWS.forEach((v, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = v.name;
  b.style.marginRight = '6px';
  b.onclick = () => setView(i);
  viewBox.appendChild(b);
});

const dayBtn = document.querySelector<HTMLButtonElement>('#day')!,
  nightBtn = document.querySelector<HTMLButtonElement>('#night')!;
function setNight(night: boolean) {
  scene.background = new THREE.Color(night ? 0x07121d : 0x9fd0f2);
  scene.fog = new THREE.FogExp2(night ? 0x07121d : 0xb9dcf2, night ? 0.0035 : 0.0016);
  hemi.intensity = night ? 0.45 : 1.2;
  hemi.color.set(night ? 0x5a8fd0 : 0xffffff);
  sun.intensity = night ? 0.25 : 2.2;
  sun.color.set(night ? 0x7fb0ff : 0xfff0d8);
  ads.setLighting(night ? 0.9 : 0.25, night);
  dayBtn.classList.toggle('on', !night);
  nightBtn.classList.toggle('on', night);
}
dayBtn.onclick = () => setNight(false);
nightBtn.onclick = () => setNight(true);
setNight(params.has('night'));
setView(Number(params.get('view') ?? 0));
// ?pos=x,y,z&look=x,y,z: any camera, for scripted shots
const v3 = (k: string) => params.get(k)?.split(',').map(Number) as [number, number, number] | undefined;
const pos = v3('pos'),
  look = v3('look');
if (pos && look) {
  camera.position.set(...pos);
  controls.target.set(...look);
  controls.update();
}

const stats = document.querySelector<HTMLElement>('#stats')!;
function resize() {
  const w = host.clientWidth,
    h = host.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
let frame = 0;
renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
  if (frame++ % 30 === 0)
    stats.textContent = `${ads.count} billboards: ${ads.triangles.toLocaleString()} triangles, ${ads.group.children.length} draw calls · whole view ${renderer.info.render.calls} calls, ${renderer.info.render.triangles.toLocaleString()} triangles`;
});
ads.ready.then(() => {
  (window as unknown as { billboardsReady: boolean }).billboardsReady = true;
});
