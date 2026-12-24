// Picture addresses from Sui NFTs (shared by the game and the race server, which checks NFT avatars).
/**
 * IPFS gateways, in the order they are tried (each must be allowed in public/_headers, img-src).
 * ipfs.io is last: since late 2026 it answers a picture embedded in another site with a bot check (HTTP 403),
 * which is why Snorkel Explorers showed no picture. The first two served the same pictures when checked from a
 * browser on 2026-11-22.
 */
export const IPFS_GATEWAYS: readonly string[] = [
  'https://ipfs.filebase.io/ipfs/',
  'https://gateway.pinata.cloud/ipfs/',
  'https://ipfs.io/ipfs/',
];
/** The IPFS path ("<cid>/file.png") of a picture address on one of the gateways, or null. */
export function ipfsPath(u: string): string | null {
  const g = IPFS_GATEWAYS.find((g) => u.startsWith(g));
  return g ? u.slice(g.length) : null;
}
/** Only https pictures (ipfs:// is turned into a gateway address). Anything else is refused. */
export function safeImageUrl(u: string): string | null {
  if (typeof u !== 'string' || u.length > 600) return null;
  let s = u.trim();
  if (s.startsWith('ipfs://')) s = IPFS_GATEWAYS[0] + s.slice(7).replace(/^ipfs\//, '');
  // A picture saved while ipfs.io was the only gateway moves to the first one.
  const path = ipfsPath(s);
  if (path !== null) s = IPFS_GATEWAYS[0] + path;
  try {
    const url = new URL(s);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export const PROXIED_PICTURE_HOSTS: readonly string[] = ['assets.alienz.tech', 'mysticyetinft.wal.app'];
export const PICTURE_PROXY_PATH = '/nft-pic';
/** Largest picture the proxy passes on (Pumplienz are 1024 px webp, well under this). */
export const PICTURE_PROXY_MAX_BYTES = 6 * 1024 * 1024;

/** The picture address the proxy may fetch: https, one of PROXIED_PICTURE_HOSTS, no port or login. Else null. */
export function proxyTarget(u: string | null): string | null {
  if (!u || u.length > 600) return null;
  try {
    const url = new URL(u);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !PROXIED_PICTURE_HOSTS.includes(url.hostname)
    )
      return null;
    return url.href;
  } catch {
    return null;
  }
}
/** Where a texture should load a picture from: through the game's proxy if its host needs it, else unchanged. */
export function texturePictureUrl(u: string, base = '/'): string {
  const t = proxyTarget(u);
  return t ? base.replace(/\/?$/, '') + PICTURE_PROXY_PATH + '?u=' + encodeURIComponent(t) : u;
}
