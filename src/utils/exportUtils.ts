/**
 * Client-side offline telemetry (CSV / JSON) and Canvas PNG export utilities.
 */

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportJSONTelemetry(filename: string, payload: unknown): void {
  const safeName = filename.endsWith('.json') ? filename : `${filename}.json`;
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  triggerDownload(blob, safeName);
}

export function exportMarkdownReport(filename: string, markdown: string): void {
  const safeName = filename.endsWith('.md') ? filename : `${filename}.md`;
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, safeName);
}

export function exportCSVTelemetry(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean>>
): void {
  const safeName = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  const escapeCell = (cell: string | number | boolean): string => {
    const str = String(cell);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  triggerDownload(blob, safeName);
}

export function exportCanvasPNG(
  canvas: HTMLCanvasElement | null,
  filename: string,
  backgroundColor = '#0b1120'
): boolean {
  if (!canvas || canvas.width === 0 || canvas.height === 0) {
    return false;
  }
  const safeName = filename.endsWith('.png') ? filename : `${filename}.png`;
  const offscreen = document.createElement('canvas');
  offscreen.width = canvas.width;
  offscreen.height = canvas.height;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return false;

  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, offscreen.width, offscreen.height);
  ctx.drawImage(canvas, 0, 0);

  offscreen.toBlob((blob) => {
    if (blob) {
      triggerDownload(blob, safeName);
    }
  }, 'image/png');
  return true;
}
