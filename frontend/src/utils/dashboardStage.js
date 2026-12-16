// 1.5.51: logical size of a Custom Dashboard. The stage keeps the aspect ratio of the chosen
// resolution and grows with the number of rows, so tiles keep a readable base size; the
// page then scales the whole stage to the real screen (kiosk) or to the editor width.
export const DASHBOARD_PRESETS = [
  { value: '800x480', label: '800 × 480 (7" display)' },
  { value: '1024x600', label: '1024 × 600 (10" display)' },
  { value: '1280x720', label: '1280 × 720 (HD)' },
  { value: '1280x800', label: '1280 × 800 (tablet)' },
  { value: '1920x1080', label: '1920 × 1080 (Full HD)' },
  { value: '2560x1440', label: '2560 × 1440 (QHD)' },
  { value: '3840x2160', label: '3840 × 2160 (4K)' },
  { value: '3440x1440', label: '3440 × 1440 (ultrawide)' },
  { value: '1080x1920', label: '1080 × 1920 (portrait)' },
  { value: '800x1280', label: '800 × 1280 (portrait tablet)' }
];

export function stageSize(config = {}) {
  const width = Math.max(320, Number(config.width) || 800);
  const height = Math.max(240, Number(config.height) || 480);
  const rows = Math.max(1, Number(config.rows) || 4);
  const columns = Math.max(1, Number(config.columns) || 8);
  const ratio = width / height;
  // about 100 px per row plus header and padding; wide grids in portrait get more height
  let logicalHeight = Math.max(480, rows * 100 + 96);
  let logicalWidth = Math.round(logicalHeight * ratio);
  const minWidth = columns * 84 + 36;
  if (logicalWidth < minWidth) {
    logicalWidth = minWidth;
    logicalHeight = Math.round(logicalWidth / ratio);
  }
  return { width: logicalWidth, height: logicalHeight };
}

/** Grid that fits the aspect ratio: rows stay, columns follow the width. */
export function suggestedColumns(width, height, rows) {
  const ratio = Math.max(0.2, (Number(width) || 800) / (Number(height) || 480));
  return Math.max(1, Math.min(24, Math.round((Number(rows) || 4) * ratio * 1.2)));
}
