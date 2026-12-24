// seats and looks. /tools/driver-preview.html?kart=ufo&view=chase&pic=/some.png&suit=e23b3b&tag=808
//   view: chase|rear|flank|front|side|top, a close-up of the head: hfront|hside|hrear|hflank, or of the hands on
//   this kart's wheel: hands|grip|arm
//   kart: any kart id   pic: a picture URL (default: the helmet emblem)   head: pebble|genesis-helmet|crash-dummy
//   anim: idle|drive|grid (watch the body move; grid: waiting, the 5-second countdown revving at the end, GO, a
//   short drive, round again)   steer: hold the wheel turned (-1..1, with no anim) to check the grip   plate: a Tag plate style (block-zero|hazard)   accent: the plate's edge colour (hex)   bg=none: transparent, no ground
//   (the rewards page's head pictures, gate/img/, were taken from this page with bg=none and the hflank/hrear views)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { KartDriver, loadPicture, DRIVER_SEATS } from './driver/racer.ts';
import { avatarSrc } from './profile/avatars.ts';

const FILES: Record<string, string> = {
  shell: 'pearl-roadster-wheels.glb',
  steam: 'brass-baron-wheels.glb',
  ufo: 'saucer-sprint-wheels.glb',
  paper: 'cardboardillac-wheels.glb',
  shopping: 'shop-rod-wheels.glb',
  cloud: 'storm-chaser-wheels.glb',
  iceshark: 'ice-shark-wheels.glb',
  timemachine: 'time-machine-wheels.glb',
  suicart: 'suicart-wheels.glb',
};
const q = new URLSearchParams(location.search);
const kartId = q.get('kart') ?? 'ufo';

const host = document.getElementById('view')!;
const clear = q.get('bg') === 'none';
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: clear });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
host.appendChild(renderer.domElement);
const scene = new THREE.Scene();
if (!clear) scene.background = new THREE.Color(0x8fd0ee);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.add(new THREE.HemisphereLight(0xffffff, 0x4a6a80, 1.2));
const sun = new THREE.DirectionalLight(0xfff0cf, 2.2);
sun.position.set(-4, 9, -6);
scene.add(sun);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(200, 200),
  new THREE.MeshStandardMaterial({ color: 0x58606c, roughness: 1 }),
);
ground.rotation.x = -Math.PI / 2;
if (!clear) scene.add(ground);
const camera = new THREE.PerspectiveCamera(64, 1, 0.1, 350);
const kart = new THREE.Group(),
  body = new THREE.Group();
kart.add(body);
scene.add(kart);

function setView(view: string) {
  const at: Record<string, [number, number, number, number]> = {
    chase: [0, 3.87, -5.23, 64],
    rear: [1.4, 2.9, -5.2, 30],
    flank: [-5.2, 2.2, 1.6, 30],
    front: [-2, 2.3, 5.4, 30],
    side: [6, 1.5, 0, 30],
    top: [0, 9, 0.01, 36],
    hfront: [0, 1.75, 2.4, 22],
    hside: [2.6, 1.75, -0.45, 22],
    hrear: [0, 1.85, -3, 22],
    hflank: [1.9, 2, 1.4, 22],
    hands: [1.25, 0.85, 1.4, 24],
    arm: [2.3, 0.15, -0.2, 24],
    collar: [1.1, 0.55, -0.9, 12],
    grip: [0.35, 1.25, 0.9, 26],
    shoulder: [1.3, 0.75, -1.6, 20],
    shoulderf: [1.4, 0.55, 0.9, 20],
  };
  const [x, y, z, fov] = at[view] ?? at.chase;
  // The arm close-ups are taken round this kart's own steering wheel.
  const hub = DRIVER_SEATS[kartId]?.rim.hub ?? [0, 0.98, 0.1],
    near = view === 'hands' || view === 'arm' || view === 'grip' || view.startsWith('shoulder') || view === 'collar';
  camera.fov = fov;
  camera.position.set(x, near ? y + hub[1] : y, near ? z + hub[2] : z);
  if (view === 'chase') camera.lookAt(0, 1.35, 5.8);
  else if (view === 'top') camera.lookAt(0, 0, 0);
  else if (near) camera.lookAt(hub[0] * 0.5, hub[1] + 0.02, hub[2] - (view === 'arm' ? 0.3 : 0.15));
  else if (view.startsWith('h')) camera.lookAt(0, 1.62, -0.4);
  else camera.lookAt(0, view === 'side' ? 1.2 : 1.45, 0);
  camera.updateProjectionMatrix();
}
function resize() {
  const w = host.clientWidth,
    h = host.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.load(`/models/lite/${FILES[kartId]}`, async (root) => {
  const visual = root.scene;
  visual.rotation.y = Math.PI / 2;
  visual.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(visual),
    size = b.getSize(new THREE.Vector3()),
    c = b.getCenter(new THREE.Vector3());
  const scale = Math.min(2.9 / size.x, 3.4 / size.z, 2.9 / size.y) * (kartId === 'paper' ? 1.15 : 1);
  visual.scale.setScalar(scale);
  visual.position.set(-c.x * scale, -b.min.y * scale, -c.z * scale);
  body.add(visual);
  const suit = q.get('suit');
  const driver = new KartDriver(kartId, { suit: suit ? parseInt(suit, 16) : null, tag: q.get('tag') ?? '808' });
  kart.add(driver.group);
  const head = q.get('head');
  if (head) driver.setHead(head);
  const plate = q.get('plate');
  if (plate) driver.setTag(q.get('tag') ?? '808', q.get('accent') ? '#' + q.get('accent') : undefined, plate);
  const pic = await loadPicture(q.get('pic') ?? avatarSrc({ kind: 'preset', id: 'emblem-helmet' }, '', '', () => null));
  if (pic) driver.setPicture(pic);
  {
    const held = Number(q.get('steer') ?? 0);
    for (let i = 0; i < 120; i++)
      driver.update(1 / 60, body, { steer: held, boosting: false, airborne: false, speed: held ? 20 : 0 });
  }
  setView(q.get('view') ?? 'chase');
  const api = { setView, render: () => renderer.render(scene, camera), scene, camera, driver, ready: true };
  (window as unknown as { __driver: typeof api }).__driver = api;
  // anim=idle: standing on the grid. anim=drive: a slalom at speed with a boost now and then.
  const anim = q.get('anim'),
    clock = new THREE.Clock();
  let t = 0;
  renderer.setAnimationLoop(() => {
    if (anim) {
      const dt = Math.min(clock.getDelta(), 0.05);
      t += dt;
      if (anim === 'grid') {
        // 6 s waiting, 5 s countdown (gas held for the last 2), then 4 s driving off.
        const c = t % 15,
          preGo = c < 11 ? 11 - c : 0,
          go = c - 11;
        driver.update(dt, body, {
          steer: go > 0 ? Math.sin(go * 1.3) * 0.5 : 0,
          boosting: false,
          airborne: false,
          speed: go > 0 ? Math.min(26, go * 12) : 0,
          preGo,
          rev: preGo > 0 && preGo < 2 ? 1 : 0,
        });
      } else
        driver.update(
          dt,
          body,
          anim === 'drive'
            ? { steer: Math.sin(t * 1.3) * Math.min(1, t / 1.5), boosting: t % 8 > 6.5, airborne: false, speed: 26 }
            : { steer: 0, boosting: false, airborne: false, speed: 0 },
        );
    }
    renderer.render(scene, camera);
  });
});
