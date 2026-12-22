# Hosting

## Current site

| | |
|---|---|
| Host | Netlify |
| Site name | `floorplan-sketch-pjz` |
| Site ID | `3a586c99-21a6-494f-823a-cc404f1e48a1` |
| Default URL | https://floorplan-sketch-pjz.netlify.app |
| Public URL | https://floorplan.putchapajamazon.com |
| Netlify account | Mike Evans’s team (`evans-mike`) |
| Linked GitHub repo | `evans-mike/floorplan-sketch` (`main`, auto-deploy enabled) |
| Built-with Netlify badge | Disabled (`built_with_badge_enabled: false`) |

## Custom domain & DNS

Served at `floorplan.putchapajamazon.com` as a subdomain of `putchapajamazon.com`, with DNS managed in Cloudflare.

| | |
|---|---|
| Cloudflare zone | `putchapajamazon.com` (zone ID `585d2d65f401be48aa6d327d3d427dc5`) |
| DNS record | `CNAME` `floorplan` → `floorplan-sketch-pjz.netlify.app`, **DNS-only (`proxied: false`)**, TTL 3600 (record ID `ba448dd7eefd2767349462231e293e42`) |
| Netlify custom domain | `floorplan.putchapajamazon.com` (`force_ssl: true`) |
| TLS | Let's Encrypt (`CN=floorplan.putchapajamazon.com`), auto-renewed by Netlify |

## Deploying updates

Pushing to `main` automatically triggers a Netlify build (`npm run build`, publish `.`).

For manual CLI deploys (directory is linked via `.netlify/state.json`):

```bash
npm run build
npx netlify-cli deploy --prod --dir . --no-build
```
