// Seeded, serialisable PRNG (mulberry32). The generator state is a single
// uint32 stored in the race snapshot, so a restored race continues the exact
// same random sequence on server and client.
export function seedToState(seed: number | string): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) return Math.floor(seed) >>> 0 || 0x9e3779b9;
  // FNV-1a for string seeds (e.g. an on-chain race id).
  let h = 0x811c9dc5;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h || 0x9e3779b9;
}
/** Advance the generator. Returns a float in [0,1) and the next state. */
export function rngNext(state: number): { value: number; state: number } {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: next };
}
