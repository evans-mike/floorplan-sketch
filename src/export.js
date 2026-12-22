// Export rendered architectural sheet SVG to PNG (2x high-DPI) or raw SVG file,
// embedding active IBM Plex web fonts as base64 data URIs so PNG exports keep exact typography.

const GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap';

let cachedFontStylePromise = null;

function slugify(name) {
  return (name || 'floorplan')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'floorplan';
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function getEmbeddedFontCss() {
  if (cachedFontStylePromise) return cachedFontStylePromise;

  cachedFontStylePromise = (async () => {
    try {
      const cssResp = await fetch(GOOGLE_FONTS_URL, { mode: 'cors' });
      if (!cssResp.ok) return '';
      const rawCss = await cssResp.text();

      // Match all remote font URLs and replace them with base64 data URIs
      const urlRegex = /url\((https:\/\/[^)]+)\)/g;
      const urls = [...new Set([...rawCss.matchAll(urlRegex)].map((m) => m[1]))];
      const replacements = new Map();

      await Promise.all(
        urls.map(async (fontUrl) => {
          try {
            const resp = await fetch(fontUrl, { mode: 'cors' });
            if (!resp.ok) return;
            const mime = resp.headers.get('content-type') || 'font/woff2';
            const b64 = arrayBufferToBase64(await resp.arrayBuffer());
            replacements.set(fontUrl, `data:${mime};base64,${b64}`);
          } catch {
            // Skip individual font slice if unreachable
          }
        })
      );

      let inlined = rawCss;
      for (const [remoteUrl, dataUri] of replacements.entries()) {
        inlined = inlined.split(remoteUrl).join(dataUri);
      }
      return inlined;
    } catch {
      cachedFontStylePromise = null;
      return '';
    }
  })();

  return cachedFontStylePromise;
}

export async function embedFontsInSvg(svgMarkup) {
  const fontCss = await getEmbeddedFontCss();
  if (!fontCss) return svgMarkup;
  const styleBlock = `<defs><style><![CDATA[\n${fontCss}\n]]></style></defs>`;
  return svgMarkup.replace(/(<svg\b[^>]*>)/, `$1\n  ${styleBlock}`);
}

export function downloadSvg(svgMarkup, projectName) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, `${slugify(projectName)}.svg`);
}

export async function downloadPng(svgMarkup, projectName, scale = 2) {
  const enrichedSvg = await embedFontsInSvg(svgMarkup);

  // Extract width & height from SVG markup
  const wMatch = enrichedSvg.match(/width="(\d+(?:\.\d+)?)"/);
  const hMatch = enrichedSvg.match(/height="(\d+(?:\.\d+)?)"/);
  const width = wMatch ? parseFloat(wMatch[1]) : 1172;
  const height = hMatch ? parseFloat(hMatch[1]) : 912;

  const svgBlob = new Blob([enrichedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#E9EEF3';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    );
    if (!pngBlob) throw new Error('Could not generate PNG blob.');
    triggerDownload(pngBlob, `${slugify(projectName)}.png`);
  } finally {
    URL.revokeObjectURL(url);
  }
}
