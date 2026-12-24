// The small part of Reg Ledger that the game client needs (the line catalogue itself stays on the race server, so
// the game's download does not carry ~400 lines of text it never shows).

export const NOISES = [
  'sigh',
  'yawn',
  'pfft',
  'groan',
  'deepsigh',
  'mm',
  'righto',
  'laugh',
  'chuckle',
  'sip',
  'burp',
  'tut',
  'whistle',
  // The booth (2026-11-26): the door as he turns up late, his chair, the dunny down the hall, the producer in his earpiece, his glass.
  'door',
  'creak',
  'flush',
  'earpiece',
  'clink',
] as const;
export type Noise = (typeof NOISES)[number];

/** Ids on the wire: line ids and `noise-<name>`. */
export const LINE_ID = /^[a-z0-9-]{1,40}$/;

/** Spoken characters a second, for timing (Reg's clips run about 14 to 16). */
export const CHARS_PER_S = 15;
/** A noise before a line, in seconds. */
export const NOISE_S = 0.8;
/** Estimated length of a line in seconds (with its noise). */
export function cueSeconds(say: string, noise: boolean): number {
  return say.length / CHARS_PER_S + 0.4 + (noise ? NOISE_S : 0);
}
