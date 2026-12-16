// Raster logos are scaled down to at most 256 px so they stay small (fast
// pages, no oversized requests). SVG and already small images stay untouched.
export function shrinkLogo(dataUrl, maxSize = 256) {
  return new Promise((resolve) => {
    const value = String(dataUrl || '');
    if (!/^data:image\/(png|jpeg|webp|gif)/.test(value)) { resolve(value); return; }
    const image = new Image();
    image.onload = () => {
      try {
        const scale = Math.min(1, maxSize / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
        if (scale >= 1 && value.length < 200000) { resolve(value); return; }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const png = canvas.toDataURL('image/png');
        resolve(png.length < value.length ? png : value);
      } catch (_) { resolve(value); }
    };
    image.onerror = () => resolve(value);
    image.src = value;
  });
}

