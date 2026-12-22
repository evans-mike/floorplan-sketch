// Export rendered architectural sheet SVG to PNG (2x high-DPI) or raw SVG file.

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

export function downloadSvg(svgMarkup, projectName) {
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, `${slugify(projectName)}.svg`);
}

export async function downloadPng(svgMarkup, projectName, scale = 2) {
  // Extract width & height from SVG markup
  const wMatch = svgMarkup.match(/width="(\d+(?:\.\d+)?)"/);
  const hMatch = svgMarkup.match(/height="(\d+(?:\.\d+)?)"/);
  const width = wMatch ? parseFloat(wMatch[1]) : 1172;
  const height = hMatch ? parseFloat(hMatch[1]) : 912;

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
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
