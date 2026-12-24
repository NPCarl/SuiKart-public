import * as THREE from 'three';
import * as L from './layout.ts';
import { groundAt, fbm } from './terrain.ts';
import { underwater, FOG_GLSL, U, SWAY_VERTEX, PALETTE, type Materials, type Textures } from './materials.ts';
import { rng, tint, mergeAll, latheMod } from './geometry.ts';

export type Animated = { update(t: number, camera: THREE.Camera): void };

/** Water "sky": gradient dome sharing the fog function, plus surface shimmer. */
export function buildSkyDome(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: U.time,
      uFogTop: U.fogTop,
      uFogHorizon: U.fogHorizon,
      uFogDeep: U.fogDeep,
      uSunDir: U.sunDir,
      uFogDensity: U.fogDensity,
      uCausticTex: U.causticTex,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = normalize(position);
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * p;
        gl_Position.z = gl_Position.w * 0.99999;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uCausticTex;
      varying vec3 vDir;
      ${FOG_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        vec3 c = ccWaterColor(d, cameraPosition.y);
        // Snell's window: bright rippling surface overhead
        if (d.y > 0.0) {
          vec2 uv = d.xz / (d.y + 0.25) * 0.9;
          float r1 = texture2D(uCausticTex, uv * 0.6 + uTime * 0.012).r;
          float r2 = texture2D(uCausticTex, uv * 0.43 - uTime * 0.009).r;
          float rip = max(r1, r2);
          float win = smoothstep(0.35, 0.95, d.y);
          c += vec3(0.75, 0.98, 1.0) * rip * win * 0.45;
          c = mix(c, vec3(0.86, 1.0, 1.0), smoothstep(0.82, 1.0, d.y) * 0.45);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(800, 48, 24), mat);
  dome.name = 'water-dome';
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.onBeforeRender = (_r, _s, cam) => {
    dome.position.copy(cam.position);
    dome.updateMatrixWorld();
  };
  return dome;
}

/** Seafloor terrain tiles following the city terraces and the abyss. */
export function buildTerrain(t: Textures): {
  group: THREE.Group;
  chunks: Array<{ obj: THREE.Object3D; cx: number; cz: number; r: number }>;
} {
  const group = new THREE.Group();
  group.name = 'terrain';
  const chunks: Array<{ obj: THREE.Object3D; cx: number; cz: number; r: number }> = [];
  const mat = underwater(
    new THREE.MeshStandardMaterial({
      map: t.ground.map,
      normalMap: t.ground.normalMap,
      roughnessMap: t.ground.roughnessMap,
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.95,
    }),
    {
      caustics: 1.2,
      key: 'terrain',
      // world-space UVs (6 m tile), glowing abyss veins
      vertexHeader: 'varying vec2 vTUv;',
      vertexBody: 'vTUv = (modelMatrix * vec4(transformed,1.0)).xz / 7.0;',
      fragmentHeader: 'varying vec2 vTUv;',
      fragmentColor: `
      float tl = dot(texture2D(map, vTUv).rgb, vec3(0.3, 0.59, 0.11));
      diffuseColor.rgb = vColor * (0.5 + 0.9 * tl);
      float deep = smoothstep(-6.0, -30.0, vCW.y);
      float veins = texture2D(uCausticTex, vCW.xz * 0.018 + vec2(0.0, uTime * 0.004)).r;
      totalEmissiveRadiance += mix(vec3(0.0), vec3(0.15, 0.85, 1.0) * smoothstep(0.5, 1.0, veins) * 0.45 + vec3(0.12, 0.05, 0.32) * 0.3, deep);`,
    },
  );
  // patch the uv source to world-space
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    sh.fragmentShader = sh.fragmentShader
      .replace(/texture2D\( map, vMapUv \)/g, 'texture2D( map, vTUv )')
      .replace(/texture2D\( normalMap, vNormalMapUv \)/g, 'texture2D( normalMap, vTUv )')
      .replace(/texture2D\( roughnessMap, vRoughnessMapUv \)/g, 'texture2D( roughnessMap, vTUv )');
  };
  const minX = -820,
    maxX = 680,
    minZ = -420,
    maxZ = 940;
  const tile = 220,
    res = 6; // metres per vertex
  const sand = new THREE.Color(0xffe9c9),
    teal = new THREE.Color(0x8fe0d4),
    abyss = new THREE.Color(0x24306a),
    plaza = new THREE.Color(0xe6efe9);
  for (let x0 = minX; x0 < maxX; x0 += tile)
    for (let z0 = minZ; z0 < maxZ; z0 += tile) {
      const n = Math.round(tile / res);
      const pos: number[] = [],
        col: number[] = [],
        idx: number[] = [];
      let keep = false;
      for (let j = 0; j <= n; j++)
        for (let i = 0; i <= n; i++) {
          const x = x0 + i * res,
            z = z0 + j * res;
          const gi = groundAt(x, z);
          pos.push(x, gi.y, z);
          if (gi.roadDist > -2) keep = true;
          const nz = fbm(x * 0.03, z * 0.03);
          const c = sand.clone().lerp(teal, nz * 0.55);
          if (gi.roadDist < 18) c.lerp(plaza, 0.35 * (1 - Math.max(0, gi.roadDist) / 18));
          c.lerp(abyss, Math.min(1, gi.abyss * 1.2));
          col.push(c.r, c.g, c.b);
        }
      if (!keep) continue;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const k = j * (n + 1) + i;
          idx.push(k, k + n + 1, k + 1, k + 1, k + n + 1, k + n + 2);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      chunks.push({ obj: mesh, cx: x0 + tile / 2, cz: z0 + tile / 2, r: tile * 0.75 + 30 });
    }
  return { group, chunks };
}

/** Volumetric-looking god rays: additive, view-faded cones from the surface. */
export function buildGodRays(): Animated & { mesh: THREE.InstancedMesh } {
  const count = 34;
  const geo = new THREE.CylinderGeometry(1, 1.9, 1, 16, 1, true);
  geo.translate(0, -0.5, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time },
    vertexShader: /* glsl */ `
      varying float vH; varying vec3 vN; varying vec3 vW; varying float vSeed;
      void main(){
        vH = -position.y;
        vec4 w = modelMatrix * instanceMatrix * vec4(position,1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        vSeed = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.07;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying float vH; varying vec3 vN; varying vec3 vW; varying float vSeed;
      void main(){
        vec3 v = normalize(cameraPosition - vW);
        float edge = pow(abs(dot(v, normalize(vN))), 1.6);
        float fall = smoothstep(0.0, 0.15, vH) * (1.0 - smoothstep(0.35, 1.0, vH));
        float flick = 0.65 + 0.35 * sin(uTime * 0.6 + vSeed * 5.0);
        float d = length(cameraPosition - vW);
        float near = smoothstep(6.0, 30.0, d);
        float a = edge * fall * flick * near * 0.16;
        gl_FragColor = vec4(vec3(0.75, 1.0, 0.95) * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'god-rays';
  const r = rng(77);
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion();
  const tilt = new THREE.Euler();
  for (let i = 0; i < count; i++) {
    const s = r() * L.LENGTH;
    const lat = (r() - 0.5) * 120;
    const f = L.sample(s);
    const x = f.x + f.rx * lat,
      z = f.z + f.rz * lat;
    const w = 5 + r() * 9,
      h = 120 + r() * 40;
    q.setFromEuler(tilt.set(0.32 + (r() - 0.5) * 0.1, 0, -0.18 + (r() - 0.5) * 0.1));
    m4.compose(new THREE.Vector3(x - 15, 85, z - 28), q, new THREE.Vector3(w, h, w));
    mesh.setMatrixAt(i, m4);
  }
  mesh.frustumCulled = false;
  return { mesh, update() {} };
}

/** Drifting plankton/marine snow: one Points draw, wraps around the camera. */
export function buildPlankton(count = 2400): Animated & { points: THREE.Points } {
  const box = 90;
  const pos = new Float32Array(count * 3),
    seed = new Float32Array(count);
  const r = rng(5);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (r() - 0.5) * box;
    pos[i * 3 + 1] = (r() - 0.5) * box * 0.5;
    pos[i * 3 + 2] = (r() - 0.5) * box;
    seed[i] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uCam: { value: new THREE.Vector3() }, uBox: { value: box }, uPR: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform vec3 uCam; uniform float uBox; uniform float uPR;
      attribute float seed; varying float vA;
      void main(){
        vec3 p = position + vec3(sin(uTime*0.3+seed*30.0)*1.5, uTime*(0.25+seed*0.35), cos(uTime*0.23+seed*20.0)*1.5);
        vec3 box = vec3(uBox, uBox*0.5, uBox);
        p = mod(p - uCam + box*0.5, box) - box*0.5 + uCam;
        vec4 mv = modelViewMatrix * vec4(p,1.0);
        float d = -mv.z;
        vA = smoothstep(uBox*0.5, uBox*0.2, d) * smoothstep(0.5, 3.0, d) * (0.35 + 0.65*seed);
        gl_PointSize = (1.2 + seed*2.2) * uPR * 40.0 / max(d, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main(){
        vec2 c = gl_PointCoord - 0.5;
        float a = smoothstep(0.5, 0.0, length(c)) * vA;
        gl_FragColor = vec4(vec3(0.85, 1.0, 0.95) * a * 0.9, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.frustumCulled = false;
  points.name = 'plankton';
  return {
    points,
    update(_t, cam) {
      mat.uniforms.uCam.value.copy((cam as THREE.PerspectiveCamera).position);
      mat.uniforms.uPR.value = window.devicePixelRatio || 1;
    },
  };
}

/** Rising bubble columns from vents, instanced spheres moving in the vertex shader. */
export function buildBubbleColumns(
  m: Materials,
  sources: Array<{ x: number; y: number; z: number }>,
): Animated & { mesh: THREE.InstancedMesh } {
  const per = 18;
  const count = sources.length * per;
  const geo = new THREE.SphereGeometry(0.22, 7, 5);
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xdffcff,
    roughness: 0.05,
    transparent: true,
    opacity: 0.45,
    clearcoat: 1,
    depthWrite: false,
  });
  underwater(mat, {
    caustics: 0,
    key: 'bubble',
    noShade: true,
    vertexHeader: 'attribute float aSeed;',
    vertexBody: `
      float cyc = fract(uTime * (0.07 + aSeed * 0.05) + aSeed * 7.0);
      transformed *= 0.6 + aSeed * 1.2;
      transformed.y += cyc * 34.0;
      transformed.x += sin(uTime * 2.0 + aSeed * 40.0 + cyc * 9.0) * 0.6 * cyc;
      transformed.z += cos(uTime * 1.7 + aSeed * 30.0 + cyc * 7.0) * 0.6 * cyc;
      transformed *= 1.0 - smoothstep(0.85, 1.0, cyc);`,
    fragmentLight: `
      vec3 vdir = normalize(vCW - cameraPosition);
      float fres = pow(1.0 - abs(dot(vdir, wN)), 2.0);
      outgoingLight += vec3(0.8, 1.0, 1.0) * fres * 0.8;
      diffuseColor.a = 0.18 + fres * 0.7;`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const seeds = new Float32Array(count);
  const r = rng(99);
  const m4 = new THREE.Matrix4();
  let i = 0;
  for (const s of sources)
    for (let k = 0; k < per; k++, i++) {
      seeds[i] = r();
      m4.makeTranslation(s.x + (r() - 0.5) * 1.2, s.y, s.z + (r() - 0.5) * 1.2);
      mesh.setMatrixAt(i, m4);
    }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  mesh.frustumCulled = false;
  mesh.name = 'bubbles';
  mesh.renderOrder = 4;
  void m;
  return { mesh, update() {} };
}

/** Stylised tropical fish: lathe body + tail, swimming via vertex shader. */
function fishGeometry(): THREE.BufferGeometry {
  // body along +Z, lathe around Z by building around Y then rotating
  const body = latheMod(
    [
      [0, -0.9],
      [0.22, -0.75],
      [0.38, -0.35],
      [0.42, 0.05],
      [0.33, 0.45],
      [0.15, 0.75],
      [0, 0.85],
    ],
    8,
    (a) => 1 - 0.38 * Math.abs(Math.cos(a)),
  );
  body.rotateX(Math.PI / 2);
  body.scale(1, 1.25, 1);
  // tail fin
  const tail = new THREE.BufferGeometry();
  tail.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, 0, -0.8, 0, 0.45, -1.35, 0, -0.45, -1.35, 0, 0, -0.8, 0, -0.45, -1.35, 0, 0.45, -1.35],
      3,
    ),
  );
  tail.computeVertexNormals();
  const dorsal = new THREE.BufferGeometry();
  dorsal.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [0, 0.45, 0.2, 0, 0.75, -0.25, 0, 0.42, -0.45, 0, 0.45, 0.2, 0, 0.42, -0.45, 0, 0.75, -0.25],
      3,
    ),
  );
  dorsal.computeVertexNormals();
  const tb = tint(body.toNonIndexed(), 0xffffff);
  // stripe colouring: vertex colour by z band
  const pos = tb.getAttribute('position'),
    col = tb.getAttribute('color');
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    const band = Math.abs(z - 0.25) < 0.1 || Math.abs(z + 0.25) < 0.08;
    const w = band ? 1 : 0;
    col.setXYZ(i, 1 - w * 0.0, 1 - w * 0.0, 1);
    if (!band) col.setXYZ(i, 0.0, 0.0, 0.0); // 0 = take instance colour
  }
  return mergeAll([tb, tint(tail, 0), tint(dorsal, 0)])!;
}

export function buildFishSchools(): Animated & { group: THREE.Group } {
  const group = new THREE.Group();
  group.name = 'fish';
  const geo = fishGeometry();
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.35,
    clearcoat: 0.8,
    side: THREE.DoubleSide,
  });
  underwater(mat, {
    caustics: 0.6,
    key: 'fish',
    noShade: true,
    vertexHeader: 'attribute vec4 aSchool; attribute vec3 aOff;',
    // aSchool: centre xz, radius, speed ; aOff: offset in school frame
    vertexBody: `
      float ang = uTime * aSchool.w / aSchool.z + aOff.x * 0.02;
      vec3 c = vec3(aSchool.x, 0.0, aSchool.y);
      float R = aSchool.z + aOff.x;
      vec3 p = c + vec3(cos(ang) * R, aOff.y + sin(uTime * 0.7 + aOff.z) * 0.8, sin(ang) * R);
      vec3 fwd = normalize(vec3(-sin(ang), 0.0, cos(ang)) * sign(aSchool.w));
      vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
      vec3 lp = transformed;
      lp.x += sin(uTime * 9.0 + aOff.z * 3.0 + lp.z * 2.4) * 0.12 * smoothstep(0.4, -1.3, lp.z);
      transformed = rt * lp.x + vec3(0.0, lp.y, 0.0) + fwd * lp.z + p;
      objectNormal = rt * objectNormal.x + vec3(0.0, objectNormal.y, 0.0) + fwd * objectNormal.z;`,
    fragmentColor: `
      // black vertex colour = instance tint; white = stripe
      `,
  });
  // Patch: compute normals before our transform – objectNormal is declared in beginnormal_vertex, which precedes project_vertex, ok.
  const r = rng(31);
  const schools: Array<{ x: number; z: number; y: number; R: number; speed: number; n: number; color: THREE.Color }> =
    [];
  const colors = [0xffb02e, 0x35d6ff, 0xff5fa2, 0xffe14d, 0x7d6bff, 0x3ff2b1];
  for (let i = 0; i < 18; i++) {
    const s = (i / 18) * L.LENGTH + r() * 40;
    const f = L.sample(s);
    const side = r() < 0.5 ? -1 : 1;
    const lat = side * (f.halfWidth + 18 + r() * 40);
    schools.push({
      x: f.x + f.rx * lat,
      z: f.z + f.rz * lat,
      y: Math.max(f.y, 0) + 7 + r() * 16,
      R: 9 + r() * 14,
      speed: (r() < 0.5 ? -1 : 1) * (3 + r() * 3),
      n: 10 + Math.floor(r() * 10),
      color: new THREE.Color(colors[i % colors.length]),
    });
  }
  // causeway/glass-tube schools: fish visible outside the glass
  for (let s = L.GLASS_TUBE_RANGE.s0; s < L.GLASS_TUBE_RANGE.s1; s += 45) {
    const f = L.sample(s);
    for (const side of [-1, 1]) {
      const lat = side * (f.halfWidth + 12 + r() * 8);
      schools.push({
        x: f.x + f.rx * lat,
        z: f.z + f.rz * lat,
        y: f.y + 3 + r() * 6,
        R: 7 + r() * 6,
        speed: side * (3 + r() * 2),
        n: 14,
        color: new THREE.Color(colors[Math.floor(r() * colors.length)]),
      });
    }
  }
  const total = schools.reduce((a, s) => a + s.n, 0);
  const mesh = new THREE.InstancedMesh(geo, mat, total);
  const aSchool = new Float32Array(total * 4),
    aOff = new Float32Array(total * 3);
  let i = 0;
  const id = new THREE.Matrix4();
  for (const sc of schools)
    for (let k = 0; k < sc.n; k++, i++) {
      aSchool.set([sc.x, sc.z, sc.R, sc.speed], i * 4);
      aOff.set([(r() - 0.5) * 6, sc.y + (r() - 0.5) * 4, r() * 10], i * 3);
      const sz = 0.7 + r() * 0.5;
      id.makeScale(sz, sz, sz);
      mesh.setMatrixAt(i, id);
      mesh.setColorAt(i, sc.color.clone().offsetHSL((r() - 0.5) * 0.04, 0, (r() - 0.5) * 0.1));
    }
  geo.setAttribute('aSchool', new THREE.InstancedBufferAttribute(aSchool, 4));
  geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(aOff, 3));
  // stripe mix: replace instance colour with white where vertex colour is white
  mat.vertexColors = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, rr) => {
    prev(sh, rr);
    sh.vertexShader = sh.vertexShader.replace(
      '#include <color_vertex>',
      `
      vColor = vec3(1.0);
      #ifdef USE_INSTANCING_COLOR
        vColor = mix(instanceColor.rgb, vec3(1.0, 0.98, 0.95), color.r);
      #endif`,
    );
  };
  mesh.frustumCulled = false;
  group.add(mesh);
  return { group, update() {} };
}

/** Kelp ribbons (instanced) with height-weighted sway. */
export function buildKelp(spots: Array<{ x: number; y: number; z: number; h: number }>): THREE.InstancedMesh {
  // a twisted ribbon strip, height 1, with leaf blades
  const segs = 8;
  const pos: number[] = [],
    idx: number[] = [],
    col: number[] = [];
  for (let blade = 0; blade < 3; blade++) {
    const rot = (blade / 3) * Math.PI * 2;
    const base = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const w = 0.35 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.08)) + 0.04;
      const twist = rot + t * 2.4;
      const off = 0.25 * Math.sin(t * 6 + blade);
      for (const sgn of [-1, 1]) {
        pos.push(Math.cos(twist) * w * sgn + off * Math.cos(rot), t, Math.sin(twist) * w * sgn + off * Math.sin(rot));
        const c = new THREE.Color(PALETTE.kelp).lerp(new THREE.Color(0xc8f05a), t * 0.7);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < segs; i++) {
      const k = base + i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = underwater(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55,
      side: THREE.DoubleSide,
      emissive: 0x0a3010,
      emissiveIntensity: 0.6,
    }),
    {
      caustics: 0.7,
      key: 'kelp',
      uniforms: { uSwayAmt: { value: 0.11 }, uSwayScale: { value: 1 } },
      vertexHeader: 'uniform float uSwayAmt; uniform float uSwayScale;',
      vertexBody: SWAY_VERTEX,
    },
  );
  const mesh = new THREE.InstancedMesh(g, mat, spots.length);
  const m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion();
  spots.forEach((s, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), i * 2.3);
    m4.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(s.h * 0.35, s.h, s.h * 0.35));
    mesh.setMatrixAt(i, m4);
  });
  // y in [0,1] then scaled by h: sway amount uses object-space y so scale sway by 1 (position.y in 0..1)
  mesh.computeBoundingSphere();
  mesh.name = 'kelp';
  return mesh;
}

/** Glow sprites in the abyss (bioluminescent drifting lights). */
export function buildAbyssGlow(t: Textures): Animated & { points: THREE.Points } {
  const r = rng(12);
  const pts: number[] = [],
    seeds: number[] = [];
  for (let i = 0; i < 260; i++) {
    const s = L.CAUSEWAY_RANGE.s0 + r() * (L.CAUSEWAY_RANGE.s1 - L.CAUSEWAY_RANGE.s0);
    const f = L.sample(s);
    const lat = (r() - 0.5) * 260;
    pts.push(f.x + f.rx * lat, L.ABYSS_FLOOR_Y + 2 + r() * 30, f.z + f.rz * lat);
    seeds.push(r());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.time, uMap: { value: t.glow }, uPR: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float uTime; uniform float uPR; attribute float seed; varying float vS;
      void main(){
        vec3 p = position + vec3(sin(uTime*0.2+seed*30.0)*3.0, sin(uTime*0.15+seed*11.0)*2.0, cos(uTime*0.17+seed*20.0)*3.0);
        vec4 mv = modelViewMatrix * vec4(p,1.0);
        vS = seed;
        gl_PointSize = (6.0 + seed * 10.0) * uPR * 60.0 / max(-mv.z, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uTime; varying float vS;
      void main(){
        float a = texture2D(uMap, gl_PointCoord).a * (0.55 + 0.45 * sin(uTime * (0.6 + vS) + vS * 20.0));
        vec3 c = mix(vec3(0.3, 0.95, 1.0), vec3(0.85, 0.45, 1.0), step(0.6, vS));
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(g, mat);
  points.name = 'abyss-glow';
  return {
    points,
    update() {
      mat.uniforms.uPR.value = window.devicePixelRatio || 1;
    },
  };
}
