# Hosting

## Current site

| | |
|---|---|
| Host | Netlify |
| Site name | `floorplan-sketch-pjz` |
| Site ID | `3a586c99-21a6-494f-823a-cc404f1e48a1` |
| Default URL | https://floorplan-sketch-pjz.netlify.app |
| Public URL | https://footprint.putchapajamazon.com |
| MCP endpoint | https://footprint.putchapajamazon.com/mcp (Netlify Function `netlify/functions/mcp.mjs`, zero-auth Streamable HTTP) |
| Legacy redirect | https://floorplan.putchapajamazon.com → 301 to `footprint.putchapajamazon.com` |
| Netlify account | Mike Evans’s team (`evans-mike`) |
| Linked GitHub repo | `evans-mike/floorplan-sketch` (`main`, auto-deploy enabled) |
| Built-with Netlify badge | Disabled (`built_with_badge_enabled: false`) |

## Custom domain & DNS

Served at `footprint.putchapajamazon.com` as a subdomain of `putchapajamazon.com`, with DNS managed in Cloudflare.

| | |
|---|---|
| Cloudflare zone | `putchapajamazon.com` (zone ID `585d2d65f401be48aa6d327d3d427dc5`) |
| Primary DNS record | `CNAME` `footprint` → `floorplan-sketch-pjz.netlify.app`, **DNS-only (`proxied: false`)**, TTL 3600 (record ID `a7cc434d7f2d6958041034466cf0c04b`) |
| Legacy alias DNS | `CNAME` `floorplan` → `floorplan-sketch-pjz.netlify.app`, **DNS-only (`proxied: false`)**, TTL 3600 (record ID `ba448dd7eefd2767349462231e293e42`) |
| Netlify custom domain | `footprint.putchapajamazon.com` (`force_ssl: true`, alias `floorplan.putchapajamazon.com` 301-redirected via `netlify.toml`) |
| TLS | Let's Encrypt (`CN=footprint.putchapajamazon.com`), auto-renewed by Netlify |

## Deploying updates

Pushing to `main` automatically triggers a Netlify build (`npm run build`, publish `.`).

For manual CLI deploys (directory is linked via `.netlify/state.json`):

```bash
npm run build
npx netlify-cli deploy --prod --dir . --no-build
```
