// Loading a track's art: a prop model as ready-to-place geometry, a picture, and checking a file is there.
import * as THREE from 'three';

/** One prop model, ready to place: its geometry (base centred on the origin), material and size. */
export type Prop = { geo: THREE.BufferGeometry; mat: THREE.Material; size: THREE.Vector3 };

/** The first mesh of a loaded model as a Prop: transforms baked in, centred on x and z, standing on y = 0. */
export function toProp(root: THREE.Object3D): Prop | null {
  root.updateMatrixWorld(true);
  let mesh: THREE.Mesh | null = null;
  root.traverse((o) => {
    if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
  });
  if (!mesh) return null;
  const m = mesh as THREE.Mesh;
  const geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
  geo.computeBoundingBox();
  const b = geo.boundingBox!,
    c = b.getCenter(new THREE.Vector3());
  geo.translate(-c.x, -b.min.y, -c.z);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const mat = Array.isArray(m.material) ? m.material[0] : m.material;
  return { geo, mat, size: b.getSize(new THREE.Vector3()) };
}

/**
 * The game's list of each track's files (src/trackDownloads.ts): true or false for a file in a track's folder, null
 * for anything else. Set once by src/main.ts; the review pages in tools/ have no list and ask the site.
 */
let knownFiles: ((url: string) => boolean | null) | null = null;
export function setKnownFiles(known: (url: string) => boolean | null) {
  knownFiles = known;
}
/** Whether the list has a file: true or false for a listed folder's file, null where there is no list to ask. */
export const fileKnown = (url: string): boolean | null => knownFiles?.(url) ?? null;

/**
 * Whether a file is there. The game answers from its list, so a track's forty optional props are not forty questions
 * to the site before the first one loads (2026-12-02); without the list it is a HEAD request (the site answers a
 * missing file with its HTML page).
 */
export async function urlExists(url: string) {
  const known = knownFiles?.(url);
  if (known != null) return known;
  try {
    const head = await fetch(url, { method: 'HEAD' });
    const type = head.headers.get('content-type') ?? '';
    return head.ok && !type.includes('text/html'); // the SPA fallback answers missing files with HTML
  } catch {
    return false;
  }
}

/** A picture, loaded (rejects when it is missing). */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('missing ' + url)); // also what the SPA fallback's HTML answer ends in
    // Through the loading manager, like three's own loaders: a file the game has already fetched is read from memory.
    img.src = THREE.DefaultLoadingManager.resolveURL(url);
  });
}
