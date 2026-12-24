import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { proxyTarget, PICTURE_PROXY_PATH, PICTURE_PROXY_MAX_BYTES } from './shared/net/pictures.ts';
import { sniffImage } from './shared/progression/rules.ts';
/**
 * The four review pages in tools/ (Coral City, the Sound Board, billboards, drivers) are for building the game, not
 * for playing it. The dev server serves them as they are (npm run dev, then /tools/<name>.html); a build leaves them
 * out, so they are not shipped to players, unless SUIKART_TOOLS=1 asks for them.
 */
const devTools: Record<string, string> =
  process.env.SUIKART_TOOLS === '1'
    ? {
        coralCityReview: resolve(process.cwd(), 'tools/coral-city-preview.html'),
        soundBoard: resolve(process.cwd(), 'tools/audio-preview.html'),
        billboards: resolve(process.cwd(), 'tools/billboard-preview.html'),
        drivers: resolve(process.cwd(), 'tools/driver-preview.html'),
      }
    : {};
export default defineConfig({
  // The dev server's stand-in for the Worker's /nft-pic (worker/index.ts): NFT pictures from hosts that refuse CORS.
  plugins: [
    {
      name: 'nft-pic',
      configureServer(server) {
        server.middlewares.use(PICTURE_PROXY_PATH, async (req, res) => {
          const target = proxyTarget(new URL(req.url ?? '', `http://${req.headers.host}`).searchParams.get('u'));
          try {
            const up = target ? await fetch(target) : null;
            const bytes = up?.ok ? new Uint8Array(await up.arrayBuffer()) : null;
            const mime = bytes && bytes.length <= PICTURE_PROXY_MAX_BYTES ? sniffImage(bytes) : null;
            if (!mime || !bytes) {
              res.statusCode = target ? 502 : 400;
              res.end();
              return;
            }
            res.setHeader('content-type', mime);
            res.end(bytes);
          } catch {
            res.statusCode = 502;
            res.end();
          }
        });
      },
    },
  ],
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        chunkFileNames(chunk) {
          if (
            !chunk.isEntry &&
            chunk.moduleIds.length &&
            chunk.moduleIds.every((id) => id.includes('/node_modules/') || id.startsWith('\0'))
          ) {
            if (chunk.moduleIds.some((id) => /\/@(mysten|shinami|noble|scure)\//.test(id)))
              return 'assets/walletSdk-[hash].js';
          }
          return 'assets/[name]-[hash].js';
        },
      },
      input: {
        game: resolve(process.cwd(), 'index.html'),
        ...devTools,
      },
    },
  },
});
