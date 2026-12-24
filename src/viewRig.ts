// upright must be able to race). Pure numbers, tested in scripts/test-view-rig.mjs. See
//
// three.js cameras are set by their vertical field of view. On a wide window that is fine: 64 degrees up and
// down is about 107 across on a phone held sideways. On the same phone held upright it is 32 across, a keyhole.
// So an upright window gets a wider vertical angle (about 50 across on a phone, 59 in a wallet browser with its
// bars), and the camera sits higher and looks further down so the kart rides in the lower middle of the screen,
// above the thumbs, with the road ahead filling the middle. It also drops back less at speed: on a tall screen
// the usual stretch left the kart small and close to the horizon.
//
// Nothing here touches the race: the sim never sees the camera.

/** The vertical angle (degrees) of a phone held upright at the standard class (64 on a wide window). */
export const UPRIGHT_FOV = 90;
/** Never wider than this: past it the top and bottom of the picture stretch badly. */
export const MAX_FOV = 98;
/**
 * Window shapes (width / height). At UPRIGHT_FROM and wider nothing changes (a tablet held upright is .75 and
 * stays almost as it was); at UPRIGHT_FULL and narrower the full upright rig is used.
 */
export const UPRIGHT_FROM = 0.78,
  UPRIGHT_FULL = 0.6;

const rad = (d: number) => (d * Math.PI) / 180,
  deg = (r: number) => (r * 180) / Math.PI;
/** The view across (degrees) of a camera with this vertical angle in a window of this shape. */
export function acrossFov(fov: number, aspect: number): number {
  return deg(2 * Math.atan(Math.tan(rad(fov) / 2) * aspect));
}

export type ViewRig = {
  /** The camera's vertical field of view, degrees. */
  fov: number;
  /** 0 on a wide window, 1 on a phone held upright, in between for squarer windows. */
  upright: number;
  /** Multipliers on the chase camera's distance behind the kart and its height above it. */
  distance: number;
  height: number;
  /** Multiplier on how far the camera drops back at top speed. */
  stretch: number;
  /** Added to the height (metres) of the point ahead of the kart that the camera looks at. */
  lookLift: number;
};
/** How upright a window is, 0..1. */
export function uprightAmount(aspect: number): number {
  if (!(aspect > 0) || !Number.isFinite(aspect)) return 0;
  return Math.min(1, Math.max(0, (UPRIGHT_FROM - aspect) / (UPRIGHT_FROM - UPRIGHT_FULL)));
}
/**
 * The rig for a window of this shape. `classFov` is the vertical angle the race's speed class asks for on a wide
 * window (faster classes are wider); an upright window adds its own widening on top, so the classes still differ.
 */
export function viewRig(aspect: number, classFov: number): ViewRig {
  const u = uprightAmount(aspect);
  if (u === 0) return { fov: classFov, upright: 0, distance: 1, height: 1, stretch: 1, lookLift: 0 };
  return {
    fov: Math.min(MAX_FOV, classFov + (UPRIGHT_FOV - 64) * u),
    upright: u,
    distance: 1 + 0.15 * u,
    height: 1 + 0.35 * u,
    stretch: 1 - 0.6 * u,
    lookLift: -0.5 * u,
  };
}
