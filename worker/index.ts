// The game site's Worker: static files, plus one exception.
//
//   GET  /nft-pic?u=<address>   an NFT picture from a host that refuses CORS, for the driver's helmet
//   everything else             the game's files (dist/, via the ASSETS binding)
//
// Some NFT picture hosts (shared/net/pictures.ts, PROXIED_PICTURE_HOSTS) send no CORS header, so a page can
// show such a picture in an <img> but cannot read it into a 3D texture. Fetched here they come from the game's
// own site instead. Only those hosts, only GET, only real pictures (png, jpeg or webp, checked by their first
// bytes) up to PICTURE_PROXY_MAX_BYTES. Kept at the edge for a day: an NFT's picture does not change.
import { PICTURE_PROXY_MAX_BYTES, PICTURE_PROXY_PATH, proxyTarget } from '../shared/net/pictures.ts';
import { sniffImage } from '../shared/progression/rules.ts';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

async function nftPicture(url: URL): Promise<Response> {
  const target = proxyTarget(url.searchParams.get('u'));
  if (!target)
    return new Response('Not a picture this site passes on.', {
      status: 400,
      headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
    });
  let up: Response;
  try {
    up = await fetch(target, {
      headers: { Accept: 'image/webp,image/png,image/jpeg,image/*' },
      cf: { cacheEverything: true, cacheTtl: 86400 },
    } as RequestInit);
  } catch {
    return new Response('The picture host did not answer.', { status: 502, headers: { 'cache-control': 'no-store' } });
  }
  // A redirect is only followed within the allowed hosts.
  if (!up.ok || (up.url && !proxyTarget(up.url)))
    return new Response('The picture host refused.', { status: 502, headers: { 'cache-control': 'no-store' } });
  const len = Number(up.headers.get('content-length') ?? 0);
  if (len > PICTURE_PROXY_MAX_BYTES)
    return new Response('Picture too large.', { status: 502, headers: { 'cache-control': 'no-store' } });
  const bytes = new Uint8Array(await up.arrayBuffer());
  const mime = bytes.length <= PICTURE_PROXY_MAX_BYTES ? sniffImage(bytes) : null;
  if (!mime) return new Response('Not a picture.', { status: 502, headers: { 'cache-control': 'no-store' } });
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': mime,
      'cache-control': 'public, max-age=86400',
      'Content-Disposition': 'inline',
    },
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === PICTURE_PROXY_PATH) {
      if (req.method !== 'GET' && req.method !== 'HEAD')
        return new Response('Only GET.', { status: 405, headers: { 'cache-control': 'no-store' } });
      return nftPicture(url);
    }
    return env.ASSETS.fetch(req);
  },
};
