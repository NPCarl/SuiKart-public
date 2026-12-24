/**
 * The giant whale's swim path (pure, three-free so tests can run it in Node).
 * An elongated loop out over the open trench west of the Glass Causeway. Once a lap it
 * swoops in low over the far end of the glass tube, belly just clear of the roof, swimming
 * head-on over the karts leaving the tube, then curves back out over the trench.
 * Local +Z is the whale's nose.
 */
import { GLASS_TUBE_RANGE, TUNNEL_CLEARANCE, sample } from './layout.ts';

export const WHALE_LENGTH = 90;
export const WHALE_WIDTH = 24;
/** Half the body's height (belly to centre line), used for roof clearance. */
export const WHALE_HALF_HEIGHT = 10;
/** Race time (s) at which the whale is lowest, right over the tube's far end (0:35); it then loops on as normal. */
export const WHALE_PASS_TIME = 35;
/** Swim speed multiplier over the original 80 s loop (1.55 = 55% faster). */
export const WHALE_SPEED = 1.55;
/** Seconds per loop: the original 80 s loop, divided by WHALE_SPEED (~51.6 s). Path shape is unchanged. */
export const WHALE_LOOP_SECONDS = 80 / WHALE_SPEED;
/** Glass tube crown height above the road (matches road.ts: TUNNEL_CLEARANCE.glass + 2.5). */
export const GLASS_TUBE_CROWN = TUNNEL_CLEARANCE.glass + 2.5;
/** Gap (m) between the whale's belly and the tube crown at the closest pass. */
export const WHALE_ROOF_GAP = 2.0;

const SEMI_MAJOR = 110; // out across the trench
const SEMI_MINOR = 70; // along the road: keeps the turn at the tube end wide enough for a 90 m body
const RISE = 6; // climbs 2*RISE metres higher over the far side of the loop

const APEX_S = GLASS_TUBE_RANGE.s1 - 25;
const apex = sample(APEX_S);
const ahead = sample(APEX_S + 1),
  behind = sample(APEX_S - 1);
const ul = Math.hypot(ahead.x - behind.x, ahead.z - behind.z);
const RU = { x: (ahead.x - behind.x) / ul, z: (ahead.z - behind.z) / ul }; // road direction
const RN = { x: apex.rx, z: apex.rz }; // road's right side: the open trench here
// The loop's long axis leans back up the tube: past the tube end the trench gives way to
// seabed and buildings, so the far side of the loop has to stay upstream.
const LEAN = 0.4,
  LN = Math.hypot(1, LEAN);
const N = { x: (RN.x - LEAN * RU.x) / LN, z: (RN.z - LEAN * RU.z) / LN };
const U = { x: (RU.x + LEAN * RN.x) / LN, z: (RU.z + LEAN * RN.z) / LN };
const APEX_Y = apex.y + GLASS_TUBE_CROWN + WHALE_ROOF_GAP + WHALE_HALF_HEIGHT;
const C = { x: apex.x + N.x * SEMI_MAJOR, z: apex.z + N.z * SEMI_MAJOR };

export type WhalePose = { x: number; y: number; z: number; yaw: number; pitch: number; roll: number };

/** Pose at race time t (seconds). Deterministic and continuous; no wall-clock or random input. */
export function whaleAt(t: number): WhalePose {
  // phi = PI is the apex over the tube, reached at WHALE_PASS_TIME
  const phi = Math.PI + (2 * Math.PI * (t - WHALE_PASS_TIME)) / WHALE_LOOP_SECONDS;
  const c = Math.cos(phi),
    s = Math.sin(phi);
  const x = C.x + N.x * SEMI_MAJOR * c + U.x * SEMI_MINOR * s;
  const z = C.z + N.z * SEMI_MAJOR * c + U.z * SEMI_MINOR * s;
  const y = APEX_Y + RISE * (1 + c);
  const dx = -N.x * SEMI_MAJOR * s + U.x * SEMI_MINOR * c;
  const dz = -N.z * SEMI_MAJOR * s + U.z * SEMI_MINOR * c;
  const dy = -RISE * s;
  const speed = Math.hypot(dx, dz);
  const ax = -N.x * SEMI_MAJOR * c - U.x * SEMI_MINOR * s;
  const az = -N.z * SEMI_MAJOR * c - U.z * SEMI_MINOR * s;
  const turn = (dx * az - dz * ax) / (speed * speed * speed);
  return {
    x,
    y,
    z,
    yaw: Math.atan2(dx, dz),
    pitch: -Math.atan2(dy, speed),
    roll: Math.max(-0.25, Math.min(0.25, turn * 10)),
  };
}
