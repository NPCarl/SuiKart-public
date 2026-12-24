# Deploying SuiKart to Cloudflare

The game is hosted as a Cloudflare Worker with static assets, named suikart, built by Cloudflare's GitHub integration. Every push to main builds and deploys; other branches get preview uploads.

| Setting (Worker -> Settings -> Build) | Value |
|---|---|
| Git repository | `NPCarl/SuiKart-public` |
| Production branch | `main` |
| Build command | `npm run build` |
| Deploy command | `npm run deploy:cloudflare` |
| Root directory | `/` (repo root) |
| Node version | 22, pinned by `.node-version` |
| Previews tab: Preview command | `npx wrangler preview` |

`wrangler.jsonc` serves `./dist` with single-page-app fallback. Its `name` must be the Worker's name (`suikart`).

**Deployment:** `worker/index.ts` serves the static site (via the `ASSETS` binding) and proxies NFT pictures from hosts that refuse CORS (`/nft-pic`). The custom domain is `suikart.tapdrop.link`; `public/_headers` is mirrored in `worker/headers.ts` because Cloudflare does not apply `_headers` to responses from Worker code.

Notes:

- `npm run build` runs all sim and asset tests, then `vite build`.
- Output is a self-contained static site: `dist/index.html` (game), `dist/admin.html` (the triage page, admin wallets only), plus `assets/`, `models/`, `ui/`, `coral-city/`. The review pages in `tools/` are served by the dev server (`npm run dev`, then `/tools/<name>.html`) and left out of a build; `SUIKART_TOOLS=1 npm run build` puts them in.
- Asset URLs go through `import.meta.env.BASE_URL`; to host under a sub-path, build with `npx vite build --base=/sub/path/`.
- `public/_headers` sets nosniff, Referrer-Policy, a CSP and immutable caching for hashed `/assets/*`.

## Troubleshooting

- **"The name in your wrangler.jsonc file (suikart) must match the name of your Worker"** even though the names match: the build system is linked to an older copy of the Worker. Disconnecting and reconnecting the Git repository did not clear it. What fixed it: the deploy command `WRANGLER_CI_MATCH_TAG= npx wrangler deploy`, which empties the variable so Wrangler skips that one check. It is safe here because Wrangler still deploys to the Worker named in `wrangler.jsonc`. If Cloudflare support later clears the stale link, the deploy command can go back to `npx wrangler deploy`.
- **Every build fails at the deploy step, although the Deploy command above is set:** the Production branch in the build settings was set to a branch that was not `main`, so pushes to `main` were built as a non-production branch and the Deploy command never ran. Fix: set Production branch to `main`. How to tell: the build log's line "Executing user deploy command:" shows a command other than the Deploy command above.
- **GitHub keeps a red check after a successful "Retry build":** a retry does not rewrite the check on the commit. The Worker's build list in the dashboard is the record; the next push gets a fresh check.
- **`ERR_UNKNOWN_FILE_EXTENSION ".ts"` on the first build step:** Node is older than 22.18. Every step in `npm run build` has the `--experimental-strip-types` flag, and `.node-version` pins Node 22.
- **The deploy command `WRANGLER_CI_MATCH_TAG= npx wrangler deploy` stopped working:** the dashboard showed that command, but the build log ran plain `npx wrangler deploy` and failed with the name error, so the build system no longer honours a leading `NAME=` in the command. Fix: the `deploy:cloudflare` script in `package.json` removes the variable itself (`env -u WRANGLER_CI_MATCH_TAG ...`), and the Deploy command is `npm run deploy:cloudflare`. Linux only, which the build image is; deploy by hand with `npx wrangler deploy`.