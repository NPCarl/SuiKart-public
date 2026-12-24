export const playersOnline = (): number | null => null;
export function onPlayersOnline(fn: (n: number | null) => void) {
  fn(playersOnline());
}
export function startPresence() {}
