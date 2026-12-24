import type * as THREE from 'three';
import type { RaceState } from '../../shared/sim/race.ts';

/** A rendered racecourse the game can switch to. */
export type TrackWorld = {
  group: THREE.Group;
  /**
   * Call every frame with seconds since race start (hazards) and the camera. `race` is the live race, for
   * worlds that show race-wide state (Sno-Fi Summit's final-lap blizzard); others ignore it. `preGo` is the
   * seconds left until GO (0 once racing; large in the menus): Sno-Fi Summit's Yeti gets up during the countdown.
   */
  update(t: number, camera: THREE.Camera, race?: RaceState, preGo?: number): void;
  /** Apply scene-level settings (background, fog). Lights go into `group`. Called once. */
  applyToScene(scene: THREE.Scene): void;
  /** Free every GPU resource owned by this world (call after removing group). */
  dispose(): void;
  /**
   * Optional opening camera shot during the pre-race countdown. `k` runs 0..1 over the countdown;
   * `blend` is how far the camera has handed over to the normal chase view (0 = all intro, 1 = chase).
   */
  introShot?(k: number): { pos: THREE.Vector3; look: THREE.Vector3; blend: number } | null;
  /** Highest the chase camera may sit at (x,z), e.g. under a deck; null = no limit. */
  cameraCeilingAt?(x: number, z: number): number | null;
  /**
   * Metres to raise the chase camera's look target at this camera position and kart heading (0 = normal view).
   * Sno-Fi Summit tilts the camera up when the Yeti is ahead and near, so all of him stays on screen.
   */
  cameraLookUp?(pos: THREE.Vector3, yaw: number): number;
};
