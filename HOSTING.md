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
| GitHub repo | `evans-mike/floorplan-sketch` |

## Custom domain & DNS

Served at `floorplan.putchapajamazon.com` as a subdomain of `putchapajamazon.com`, with DNS managed in Cloudflare.

| | |
|---|---|
| Cloudflare zone | `putchapajamazon.com` (zone ID `585d2d65f401be48aa6d327d3d427dc5`) |
| DNS record | `CNAME` `floorplan` → `floorplan-sketch-pjz.netlify.app`, **DNS-only (`proxied: false`)**, TTL 3600 (record ID `ba448dd7eefd2767349462231e293e42`) |
| Netlify custom domain | `floorplan.putchapajamazon.com` (`force_ssl: true`) |
| TLS | Let's Encrypt (`CN=floorplan.putchapajamazon.com`), auto-renewed by Netlify |

## Deploying updates

This directory is linked to the Netlify site via `.netlify/state.json` (gitignored).

```bash
npm run build
npx netlify-cli deploy --prod --dir . --no-build
```

To enable automatic deploys on push to `main`, connect `evans-mike/floorplan-sketch` in Netlify site settings (`Build command: npm run build`, `Publish directory: .`).
