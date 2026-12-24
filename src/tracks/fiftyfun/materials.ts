// Area Fifty-Fun: greybox materials and canvas textures.
// Above ground: sandy beige, rust, sun-faded turquoise and pink, warm bulbs, lime neon.
// Underground: grey concrete, steel, yellow-and-black hazard stripes, polished chrome. Green only for alien things.
import * as THREE from 'three';

export const PAL = {
  sand: new THREE.Color(0xd9b48a),
  sandDark: new THREE.Color(0xa9805a),
  rust: new THREE.Color(0xa4532c),
  turquoise: new THREE.Color(0x3fb8af),
  pink: new THREE.Color(0xf07a9a),
  bulb: new THREE.Color(0xffc36a),
  lime: new THREE.Color(0x8cff2e),
  concrete: new THREE.Color(0x8c8f93),
  steel: new THREE.Color(0x5d6670),
  hazard: new THREE.Color(0xffc21a),
  red: new THREE.Color(0xff2a1a),
  green: new THREE.Color(0x3dff6a),
  cool: new THREE.Color(0xdff4ff),
  duskFog: new THREE.Color(0xc98a6a),
  baseFog: new THREE.Color(0x15191e),
};
export const DUSK_FOG_DENSITY = 0.0019,
  BASE_FOG_DENSITY = 0.0065;

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, repeat = true) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
/** Seeded speckle so the noise looks the same every load. */
function speckle(c: CanvasRenderingContext2D, w: number, h: number, n: number, cols: string[], seed: number, size = 2) {
  let s = seed;
  const r = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = 0; i < n; i++) {
    c.fillStyle = cols[Math.floor(r() * cols.length)];
    c.fillRect(r() * w, r() * h, size * (0.5 + r()), size * (0.5 + r()));
  }
}

export function asphaltTexture() {
  return canvas(256, 256, (c) => {
    c.fillStyle = '#4a4644';
    c.fillRect(0, 0, 256, 256);
    speckle(c, 256, 256, 5000, ['#3c3937', '#57524f', '#605a55', '#433f3c'], 7);
  });
}
export function sandTexture() {
  return canvas(256, 256, (c) => {
    c.fillStyle = '#d4ae84';
    c.fillRect(0, 0, 256, 256);
    speckle(c, 256, 256, 6000, ['#c9a275', '#e0bd94', '#bf956a', '#d8b58c'], 11, 3);
  });
}
export function concreteTexture() {
  return canvas(256, 256, (c) => {
    c.fillStyle = '#8a8d90';
    c.fillRect(0, 0, 256, 256);
    speckle(c, 256, 256, 4000, ['#7f8285', '#95989b', '#86898c'], 13);
    // form-work seams every quarter
    c.strokeStyle = 'rgba(40,44,48,.35)';
    c.lineWidth = 2;
    for (const x of [0, 128]) c.strokeRect(x, 0, 128, 256);
  });
}
/** Diagonal yellow and black stripes (UV x along, y across). */
export function hazardTexture() {
  return canvas(128, 128, (c) => {
    c.fillStyle = '#111';
    c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#ffc21a';
    for (let i = -128; i < 256; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + 16, 0);
      c.lineTo(i + 16 + 128, 128);
      c.lineTo(i + 128, 128);
      c.closePath();
      c.fill();
    }
  });
}
/** Lime chevrons (pointing along +v) on transparent, for the tractor-beam boost pads. */
export function chevronTexture() {
  return canvas(128, 128, (c) => {
    c.clearRect(0, 0, 128, 128);
    c.fillStyle = '#8cff2e';
    for (const y0 of [8, 72]) {
      c.beginPath();
      c.moveTo(8, y0 + 44);
      c.lineTo(64, y0);
      c.lineTo(120, y0 + 44);
      c.lineTo(120, y0 + 60);
      c.lineTo(64, y0 + 18);
      c.lineTo(8, y0 + 60);
      c.closePath();
      c.fill();
    }
  });
}
/** Black and white start/finish checker. */
export function checkerTexture() {
  return canvas(128, 128, (c) => {
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j++) {
        c.fillStyle = (i + j) % 2 ? '#111' : '#f4efe6';
        c.fillRect(i * 16, j * 16, 16, 16);
      }
  });
}
/** Yellow diamond warning board with a black radiation trefoil (no letters). */
export function toxicSignTexture() {
  return canvas(
    256,
    256,
    (c) => {
      c.clearRect(0, 0, 256, 256);
      c.save();
      c.translate(128, 128);
      c.rotate(Math.PI / 4);
      c.fillStyle = '#111';
      c.fillRect(-86, -86, 172, 172);
      c.fillStyle = '#ffc21a';
      c.fillRect(-78, -78, 156, 156);
      c.restore();
      c.fillStyle = '#111';
      c.save();
      c.translate(128, 128);
      for (let k = 0; k < 3; k++) {
        c.beginPath();
        const a = (k * Math.PI * 2) / 3 - Math.PI / 2;
        c.moveTo(Math.cos(a - 0.5) * 14, Math.sin(a - 0.5) * 14);
        c.arc(0, 0, 54, a - 0.5, a + 0.5);
        c.lineTo(Math.cos(a + 0.5) * 14, Math.sin(a + 0.5) * 14);
        c.arc(0, 0, 14, a + 0.5, a - 0.5, true);
        c.fill();
      }
      c.beginPath();
      c.arc(0, 0, 9, 0, Math.PI * 2);
      c.fill();
      c.restore();
    },
    false,
  );
}

export function std(color: THREE.ColorRepresentation, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...opts });
}
export function glow(color: THREE.Color, intensity = 1, opts: Partial<THREE.MeshBasicMaterialParameters> = {}) {
  return new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(intensity), toneMapped: false, ...opts });
}

/** Dusk sky dome: deep violet overhead, a warm orange band at the horizon, a low sun glow in the west. */
export function skyMaterial(sunDir: THREE.Vector3) {
  return new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sunDir.clone().normalize() } },
    vertexShader: /* glsl */ `varying vec3 vDir;void main(){vDir=normalize((modelMatrix*vec4(position,1.0)).xyz-cameraPosition);gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.0);gl_Position.z=gl_Position.w;}`,
    fragmentShader: /* glsl */ `
   uniform vec3 uSun;varying vec3 vDir;
   void main(){
    float h=clamp(vDir.y,-0.2,1.0);
    vec3 top=vec3(0.16,0.10,0.30),mid=vec3(0.78,0.38,0.42),low=vec3(1.0,0.62,0.32);
    vec3 col=mix(low,mid,smoothstep(0.0,0.18,h));col=mix(col,top,smoothstep(0.18,0.75,h));
    float s=max(dot(normalize(vDir),uSun),0.0);
    col+=vec3(1.0,0.55,0.25)*pow(s,24.0)*0.9+vec3(1.0,0.75,0.45)*pow(s,400.0)*2.0;
    if(h<0.0)col=mix(col,vec3(0.55,0.34,0.24),smoothstep(0.0,-0.12,h));
    gl_FragColor=vec4(col,1.0);
    #include <colorspace_fragment>
   }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}

/** Additive soft beam (tractor beam over a boost pad): bright at the base, fading upward. */
export function beamMaterial(color: THREE.Color) {
  return new THREE.ShaderMaterial({
    uniforms: { uCol: { value: color.clone() }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: /* glsl */ `
   uniform vec3 uCol;uniform float uTime;varying vec2 vUv;
   void main(){
    float a=(1.0-vUv.y)*0.32*(0.75+0.25*sin(vUv.y*28.0-uTime*6.0));
    gl_FragColor=vec4(uCol*a,1.0);
    #include <colorspace_fragment>
   }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
  });
}
