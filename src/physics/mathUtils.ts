/**
 * Numerical safety guards and complex arithmetic utilities for physics solvers.
 */

export interface Complex {
  re: number;
  im: number;
}

/**
 * Clamp a number to [min, max] while guarding against NaN and Infinity.
 */
export function clampFinite(value: number, min: number, max: number, fallback?: number): number {
  if (!Number.isFinite(value)) {
    if (fallback !== undefined && Number.isFinite(fallback)) {
      return Math.min(max, Math.max(min, fallback));
    }
    return 0.5 * (min + max);
  }
  return Math.min(max, Math.max(min, value));
}

/**
 * Guard any scalar against NaN or Infinity.
 */
export function finiteOr(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function complex(re = 0, im = 0): Complex {
  return {
    re: finiteOr(re, 0),
    im: finiteOr(im, 0),
  };
}

export function cAdd(a: Complex, b: Complex): Complex {
  return { re: a.re + b.re, im: a.im + b.im };
}

export function cSub(a: Complex, b: Complex): Complex {
  return { re: a.re - b.re, im: a.im - b.im };
}

export function cMul(a: Complex, b: Complex): Complex {
  return {
    re: a.re * b.re - a.im * b.im,
    im: a.re * b.im + a.im * b.re,
  };
}

export function cScale(a: Complex, s: number): Complex {
  return { re: a.re * s, im: a.im * s };
}

export function cConj(a: Complex): Complex {
  return { re: a.re, im: -a.im };
}

export function cAbs2(a: Complex): number {
  return a.re * a.re + a.im * a.im;
}

export function cAbs(a: Complex): number {
  return Math.hypot(a.re, a.im);
}

export function cExp(theta: number): Complex {
  const safeTheta = finiteOr(theta, 0);
  return { re: Math.cos(safeTheta), im: Math.sin(safeTheta) };
}

export function linspace(start: number, end: number, count: number): number[] {
  const n = Math.max(1, Math.floor(count));
  if (n === 1) return [start];
  const step = (end - start) / (n - 1);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    out[i] = start + i * step;
  }
  return out;
}
