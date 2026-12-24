// Pictures on IPFS are fetched through a public gateway, and any one gateway can be slow, down or refuse
// pictures embedded in another site. When a picture fails to load, the same picture is asked for from the next
// gateway (schema.ts, IPFS_GATEWAYS). A gateway that failed for a picture is remembered for the visit, so a
// screen that is drawn again starts from one that worked.
import { ipfsPath, nextImageUrl } from '../profile/schema.ts';

/** IPFS path -> the address that is being tried or that worked. */
const settled = new Map<string, string>();

/** Where to load a picture from now: itself, or (IPFS) the gateway it last moved to. */
export function pictureUrl(url: string): string {
  const path = ipfsPath(url);
  return path === null ? url : (settled.get(path) ?? url);
}
/** Listen for pictures that fail anywhere on the page (error events do not bubble, so this captures them). */
export function installPictureFallback(doc: Document = document): void {
  doc.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;
      const from = img.getAttribute('src') ?? '',
        next = nextImageUrl(from),
        path = ipfsPath(from);
      if (!next || path === null) return;
      settled.set(path, next);
      img.src = next;
    },
    true,
  );
}
