/**
 * Shared 2D Canvas plotting primitives (axes, gridlines, multi-series curves, colorbars).
 */

export interface PlotSeries {
  label: string;
  color: string;
  data: Array<{ x: number; y: number }>;
  dashed?: boolean;
  lineWidth?: number;
}

export interface PlotMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const DEFAULT_MARGINS: PlotMargins = {
  top: 22,
  right: 18,
  bottom: 34,
  left: 50,
};

export function drawLinePlot(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  seriesList: PlotSeries[],
  options: {
    xLabel?: string;
    yLabel?: string;
    xMin?: number;
    xMax?: number;
    yMin?: number;
    yMax?: number;
    margins?: PlotMargins;
    title?: string;
  } = {}
): void {
  const m = options.margins ?? DEFAULT_MARGINS;
  const plotW = Math.max(40, width - m.left - m.right);
  const plotH = Math.max(40, height - m.top - m.bottom);

  let xMin = options.xMin ?? Infinity;
  let xMax = options.xMax ?? -Infinity;
  let yMin = options.yMin ?? Infinity;
  let yMax = options.yMax ?? -Infinity;

  if (xMin === Infinity || xMax === -Infinity || yMin === Infinity || yMax === -Infinity) {
    for (const s of seriesList) {
      for (const pt of s.data) {
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        if (options.xMin === undefined && pt.x < xMin) xMin = pt.x;
        if (options.xMax === undefined && pt.x > xMax) xMax = pt.x;
        if (options.yMin === undefined && pt.y < yMin) yMin = pt.y;
        if (options.yMax === undefined && pt.y > yMax) yMax = pt.y;
      }
    }
  }

  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMax <= xMin) {
    xMin = 0;
    xMax = 1;
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin) {
    yMin = 0;
    yMax = 1;
  }

  const toPxX = (x: number): number => m.left + ((x - xMin) / (xMax - xMin)) * plotW;
  const toPxY = (y: number): number => m.top + (1 - (y - yMin) / (yMax - yMin)) * plotH;

  // Background
  ctx.fillStyle = '#080d1a';
  ctx.fillRect(0, 0, width, height);

  // Gridlines (4 intervals)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#94a3b8';

  const nTicks = 4;
  for (let i = 0; i <= nTicks; i++) {
    const frac = i / nTicks;
    const gx = m.left + frac * plotW;
    const gy = m.top + frac * plotH;

    ctx.beginPath();
    ctx.moveTo(gx, m.top);
    ctx.lineTo(gx, m.top + plotH);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(m.left, gy);
    ctx.lineTo(m.left + plotW, gy);
    ctx.stroke();

    const xVal = xMin + frac * (xMax - xMin);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(xVal.toFixed(1), gx, m.top + plotH + 5);

    const yVal = yMax - frac * (yMax - yMin);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(yVal.toFixed(2), m.left - 6, gy);
  }

  // Border box
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.strokeRect(m.left, m.top, plotW, plotH);

  // Title & axis labels
  if (options.title) {
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '600 11.5px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(options.title, m.left, 5);
  }

  if (options.xLabel) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(options.xLabel, m.left + plotW / 2, height - 2);
  }

  if (options.yLabel) {
    ctx.save();
    ctx.translate(12, m.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(options.yLabel, 0, 0);
    ctx.restore();
  }

  // Clip & draw series
  ctx.save();
  ctx.beginPath();
  ctx.rect(m.left, m.top, plotW, plotH);
  ctx.clip();

  for (const series of seriesList) {
    if (series.data.length === 0) continue;
    ctx.beginPath();
    ctx.strokeStyle = series.color;
    ctx.lineWidth = series.lineWidth ?? 2;
    ctx.setLineDash(series.dashed ? [5, 4] : []);

    let started = false;
    for (const pt of series.data) {
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      const px = toPxX(pt.x);
      const py = toPxY(pt.y);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.setLineDash([]);
}

/**
 * Viridis-inspired scientific perceptually smooth RGB mapping for t in [0, 1].
 */
export function colorMapPlasma(t: number): [number, number, number] {
  const u = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const r = Math.round(255 * Math.min(1, Math.max(0, 0.05 + 1.15 * Math.pow(u, 0.85))));
  const g = Math.round(255 * Math.min(1, Math.max(0, -0.15 + 1.1 * Math.sin(u * Math.PI * 0.88))));
  const b = Math.round(255 * Math.min(1, Math.max(0, 0.38 + 0.62 * Math.cos(u * Math.PI * 0.92))));
  return [r, g, b];
}

/**
 * Diverging blue-dark-amber/rose colormap for signed values in [-1, 1].
 */
export function colorMapDiverging(tSigned: number): [number, number, number] {
  const u = Math.min(1, Math.max(-1, Number.isFinite(tSigned) ? tSigned : 0));
  if (u >= 0) {
    return [
      Math.round(14 + 238 * u),
      Math.round(22 + 165 * Math.pow(u, 1.1)),
      Math.round(42 + 28 * u),
    ];
  } else {
    const a = -u;
    return [
      Math.round(14 + 42 * a),
      Math.round(22 + 168 * a),
      Math.round(42 + 206 * a),
    ];
  }
}
