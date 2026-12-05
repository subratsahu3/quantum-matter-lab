import { clampFinite, complex, cMul, cConj, type Complex } from './mathUtils';

export type BoundaryCondition = 'open' | 'periodic';

export interface SSHParams {
  /** Intracell hopping v */
  v: number;
  /** Intercell hopping w */
  w: number;
  /** Number of unit cells N (total sites = 2N) */
  numCells: number;
  /** Boundary condition */
  boundary: BoundaryCondition;
  /** Chiral-preserving hopping disorder amplitude delta_t (uniform in [-delta_t, +delta_t]) */
  disorder?: number;
  /** Deterministic PRNG seed for hopping disorder */
  disorderSeed?: number;
}

export interface SSHEigenstate {
  index: number;
  energy: number;
  /** Probability density |psi_i|^2 across all 2N sites */
  probDensity: number[];
  /** True if near zero energy and localized at boundaries in OBC */
  isEdgeState: boolean;
}

export interface DVectorPoint {
  k: number;
  dx: number;
  dy: number;
}

export interface SSHResult {
  params: Required<SSHParams>;
  energies: number[];
  states: SSHEigenstate[];
  windingNumber: number;
  isCritical: boolean;
  bandGap: number;
  bulkGap: number;
  zeroModeSplitting: number;
  dLoop: DVectorPoint[];
}

export interface QWZParams {
  /** Dirac mass parameter m */
  mass: number;
  /** Brillouin zone grid resolution Nk x Nk */
  gridSize: number;
}

export interface QWZResult {
  params: QWZParams;
  /** Exact Fukui-Hatsugai-Suzuki plaquette Chern number in {-1, 0, +1} */
  chernNumber: number;
  /** Raw sum of plaquette flux / (2*pi) before rounding */
  rawChernSum: number;
  /** Minimum bulk band gap 2 * min |d(k)| */
  bandGap: number;
  /** Analytical/plaquette Berry curvature grid (row-major ky * N + kx) */
  berryCurvature: Float64Array;
  /** Upper band energy E_+(kx, ky) grid (row-major ky * N + kx) */
  energyUpper: Float64Array;
  /** k coordinates in [-pi, pi) */
  kAxis: number[];
}

export const DEFAULT_SSH_PARAMS: Required<SSHParams> = {
  v: 0.45,
  w: 1.25,
  numCells: 16,
  boundary: 'open',
  disorder: 0,
  disorderSeed: 42,
};

export const DEFAULT_QWZ_PARAMS: QWZParams = {
  mass: -1.0,
  gridSize: 32,
};

export function sanitizeSSHParams(params: SSHParams): Required<SSHParams> {
  return {
    v: clampFinite(params.v, -4, 4, 0.45),
    w: clampFinite(params.w, -4, 4, 1.25),
    numCells: Math.max(4, Math.min(40, Math.round(params.numCells || 16))),
    boundary: params.boundary === 'periodic' ? 'periodic' : 'open',
    disorder: clampFinite(params.disorder ?? 0, 0, 3.0, 0),
    disorderSeed: Math.max(1, Math.round(Math.abs(params.disorderSeed ?? 42))),
  };
}

function createTopologyRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sanitizeQWZParams(params: QWZParams): QWZParams {
  return {
    mass: clampFinite(params.mass, -4, 4, -1.0),
    gridSize: Math.max(12, Math.min(64, Math.round(params.gridSize || 32))),
  };
}

/**
 * Exact real symmetric matrix eigensolver using classical cyclic Jacobi rotations.
 * Returns eigenvalues sorted ascending and corresponding orthonormal eigenvectors (columns).
 */
export function solveSymmetricJacobi(
  matrix: Float64Array,
  n: number,
  maxSweeps = 60
): { eigenvalues: number[]; eigenvectors: Float64Array } {
  const a = new Float64Array(matrix);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    v[i * n + i] = 1;
  }

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOffDiag = 0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        const absApq = Math.abs(apq);
        if (absApq > maxOffDiag) maxOffDiag = absApq;
        if (absApq < 1e-12) continue;

        const app = a[p * n + p];
        const aqq = a[q * n + q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        a[p * n + p] = app - t * apq;
        a[q * n + q] = aqq + t * apq;
        a[p * n + q] = 0;
        a[q * n + p] = 0;

        for (let r = 0; r < n; r++) {
          if (r === p || r === q) continue;
          const arp = a[r * n + p];
          const arq = a[r * n + q];
          const newArp = c * arp - s * arq;
          const newArq = s * arp + c * arq;
          a[r * n + p] = newArp;
          a[p * n + r] = newArp;
          a[r * n + q] = newArq;
          a[q * n + r] = newArq;
        }

        for (let r = 0; r < n; r++) {
          const vrp = v[r * n + p];
          const vrq = v[r * n + q];
          v[r * n + p] = c * vrp - s * vrq;
          v[r * n + q] = s * vrp + c * vrq;
        }
      }
    }
    if (maxOffDiag < 1e-11) break;
  }

  // Sort eigenvalues and corresponding eigenvectors ascending
  const indices = Array.from({ length: n }, (_, i) => i);
  indices.sort((i, j) => a[i * n + i] - a[j * n + j]);

  const eigenvalues = new Array<number>(n);
  const sortedVecs = new Float64Array(n * n);
  for (let col = 0; col < n; col++) {
    const srcCol = indices[col];
    eigenvalues[col] = a[srcCol * n + srcCol];
    for (let row = 0; row < n; row++) {
      sortedVecs[row * n + col] = v[row * n + srcCol];
    }
  }

  return { eigenvalues, eigenvectors: sortedVecs };
}

/**
 * Solve the 1D Su-Schrieffer-Heeger (SSH) dimerized chain model.
 */
export function solveSSHModel(rawParams: SSHParams): SSHResult {
  const params = sanitizeSSHParams(rawParams);
  const { v, w, numCells, boundary, disorder, disorderSeed } = params;
  const dim = 2 * numCells;
  const h = new Float64Array(dim * dim);
  const rng = createTopologyRng(disorderSeed);

  for (let cell = 0; cell < numCells; cell++) {
    const aIdx = 2 * cell;
    const bIdx = 2 * cell + 1;
    // Intracell hopping v + delta_v (preserves chiral symmetry)
    const dv = disorder > 0 ? disorder * (2 * rng() - 1) : 0;
    const vEff = v + dv;
    h[aIdx * dim + bIdx] = vEff;
    h[bIdx * dim + aIdx] = vEff;

    // Intercell hopping w + delta_w (preserves chiral symmetry)
    const dw = disorder > 0 ? disorder * (2 * rng() - 1) : 0;
    const wEff = w + dw;
    if (cell < numCells - 1) {
      const nextA = 2 * (cell + 1);
      h[bIdx * dim + nextA] = wEff;
      h[nextA * dim + bIdx] = wEff;
    } else if (boundary === 'periodic') {
      h[bIdx * dim + 0] = wEff;
      h[0 * dim + bIdx] = wEff;
    }
  }

  const { eigenvalues, eigenvectors } = solveSymmetricJacobi(h, dim);

  // Build bulk d(k) loop and exact winding number (clean reference)
  const nK = 240;
  const dLoop: DVectorPoint[] = [];
  let totalAngle = 0;

  for (let i = 0; i <= nK; i++) {
    const k = -Math.PI + (2 * Math.PI * i) / nK;
    const dx = v + w * Math.cos(k);
    const dy = w * Math.sin(k);
    dLoop.push({ k, dx, dy });

    if (i > 0) {
      const prev = dLoop[i - 1];
      const magPrev = Math.hypot(prev.dx, prev.dy);
      const magCurr = Math.hypot(dx, dy);
      if (magPrev > 1e-9 && magCurr > 1e-9) {
        const cross = prev.dx * dy - prev.dy * dx;
        const dot = prev.dx * dx + prev.dy * dy;
        totalAngle += Math.atan2(cross, dot);
      }
    }
  }

  const isCritical = Math.abs(Math.abs(v) - Math.abs(w)) < 1e-4;
  const rawWinding = Math.abs(totalAngle / (2 * Math.PI));
  const windingNumber = isCritical ? 0 : Math.round(rawWinding);
  const cleanBandGap = 2 * Math.abs(Math.abs(v) - Math.abs(w));

  const isTopoOBC = boundary === 'open' && Math.abs(v) < Math.abs(w) && numCells >= 2;
  const bulkGap = isTopoOBC
    ? Math.max(0, eigenvalues[numCells + 1] - eigenvalues[numCells - 2])
    : Math.max(0, eigenvalues[numCells] - eigenvalues[numCells - 1]);
  const bandGap = disorder > 0 ? bulkGap : cleanBandGap;
  const zeroModeSplitting = isTopoOBC
    ? Math.abs(eigenvalues[numCells] - eigenvalues[numCells - 1])
    : 0;

  const edgeSpan = Math.min(6, Math.floor(dim / 4));
  const states: SSHEigenstate[] = eigenvalues.map((energy, col) => {
    const probDensity = new Array<number>(dim);
    let edgeWeight = 0;
    for (let row = 0; row < dim; row++) {
      const amp = eigenvectors[row * dim + col];
      const p = amp * amp;
      probDensity[row] = p;
      if (row < edgeSpan || row >= dim - edgeSpan) {
        edgeWeight += p;
      }
    }
    const isEdgeState =
      isTopoOBC &&
      Math.abs(energy) < Math.max(0.08, 0.2 * Math.max(cleanBandGap, bulkGap)) &&
      edgeWeight > 0.6;

    return {
      index: col,
      energy,
      probDensity,
      isEdgeState,
    };
  });

  return {
    params,
    energies: eigenvalues,
    states,
    windingNumber,
    isCritical,
    bandGap,
    bulkGap,
    zeroModeSplitting,
    dLoop,
  };
}

/**
 * Lower-band eigenstate |u_-(kx, ky)> of H(k) = d(k) . sigma.
 * Uses smooth branch switching based on sign of dz to avoid Dirac string singularities
 * inside individual k-points before FHS gauge-invariant plaquette product.
 */
function qwzLowerEigenstate(dx: number, dy: number, dz: number): [Complex, Complex] {
  const dMag = Math.hypot(dx, dy, dz);
  if (dMag < 1e-12) {
    return [complex(1, 0), complex(0, 0)];
  }
  if (dz >= 0) {
    const denom = Math.sqrt(2 * dMag * (dMag + dz));
    return [
      complex(dx / denom, -dy / denom),
      complex(-(dMag + dz) / denom, 0),
    ];
  } else {
    const denom = Math.sqrt(2 * dMag * (dMag - dz));
    return [
      complex((dMag - dz) / denom, 0),
      complex(-dx / denom, -dy / denom),
    ];
  }
}

function innerProduct(u: [Complex, Complex], v: [Complex, Complex]): Complex {
  // <u | v> = u0* v0 + u1* v1
  const t0 = cMul(cConj(u[0]), v[0]);
  const t1 = cMul(cConj(u[1]), v[1]);
  return { re: t0.re + t1.re, im: t0.im + t1.im };
}

function normalizeLink(z: Complex): Complex {
  const mag = Math.hypot(z.re, z.im);
  if (mag < 1e-14) return complex(1, 0);
  return { re: z.re / mag, im: z.im / mag };
}

/**
 * Solve the 2D Qi-Wu-Zhang (QWZ) Chern Insulator model:
 * H(k) = sin(kx) sigma_x + sin(ky) sigma_y + (m + cos(kx) + cos(ky)) sigma_z
 * Computes exact Fukui-Hatsugai-Suzuki plaquette Chern number and Berry curvature map.
 */
export function solveQWZModel(rawParams: QWZParams): QWZResult {
  const params = sanitizeQWZParams(rawParams);
  const { mass, gridSize: N } = params;
  const dk = (2 * Math.PI) / N;

  const kAxis = new Array<number>(N);
  for (let i = 0; i < N; i++) {
    kAxis[i] = -Math.PI + i * dk;
  }

  const eigenstates: Array<[Complex, Complex]> = new Array(N * N);
  const energyUpper = new Float64Array(N * N);
  let minD = Infinity;

  for (let iy = 0; iy < N; iy++) {
    const ky = kAxis[iy];
    const sinKy = Math.sin(ky);
    const cosKy = Math.cos(ky);
    for (let ix = 0; ix < N; ix++) {
      const kx = kAxis[ix];
      const dx = Math.sin(kx);
      const dy = sinKy;
      const dz = mass + Math.cos(kx) + cosKy;
      const dMag = Math.hypot(dx, dy, dz);
      if (dMag < minD) minD = dMag;

      const idx = iy * N + ix;
      energyUpper[idx] = dMag;
      eigenstates[idx] = qwzLowerEigenstate(dx, dy, dz);
    }
  }

  // Link variables Ux(ix, iy) and Uy(ix, iy)
  const ux = new Array<Complex>(N * N);
  const uy = new Array<Complex>(N * N);

  for (let iy = 0; iy < N; iy++) {
    const nextIy = (iy + 1) % N;
    for (let ix = 0; ix < N; ix++) {
      const nextIx = (ix + 1) % N;
      const idx = iy * N + ix;
      const uCurr = eigenstates[idx];
      ux[idx] = normalizeLink(innerProduct(uCurr, eigenstates[iy * N + nextIx]));
      uy[idx] = normalizeLink(innerProduct(uCurr, eigenstates[nextIy * N + ix]));
    }
  }

  // Gauge-invariant plaquette Berry flux F12 and Berry curvature Omega = F12 / dk^2
  const berryCurvature = new Float64Array(N * N);
  let fluxSum = 0;
  const invDk2 = 1 / (dk * dk);

  for (let iy = 0; iy < N; iy++) {
    const nextIy = (iy + 1) % N;
    for (let ix = 0; ix < N; ix++) {
      const nextIx = (ix + 1) % N;
      const idx = iy * N + ix;

      // Plaquette loop: Ux(x,y) * Uy(x+1,y) * Ux*(x,y+1) * Uy*(x,y)
      const p1 = ux[idx];
      const p2 = uy[iy * N + nextIx];
      const p3 = cConj(ux[nextIy * N + ix]);
      const p4 = cConj(uy[idx]);

      const loop = cMul(cMul(p1, p2), cMul(p3, p4));
      // Flip sign so standard Chern number convention C = +1 for 0 < m < 2 or -2 < m < 0 matches F = i * F12
      const f12 = -Math.atan2(loop.im, loop.re);
      fluxSum += f12;
      berryCurvature[idx] = f12 * invDk2;
    }
  }

  const rawChernSum = fluxSum / (2 * Math.PI);
  const bandGap = 2 * minD;
  const isCritical = bandGap < 1e-3;
  const roundedChern = Math.round(rawChernSum);
  const chernNumber = isCritical || roundedChern === 0 ? 0 : roundedChern;

  return {
    params,
    chernNumber,
    rawChernSum,
    bandGap,
    berryCurvature,
    energyUpper,
    kAxis,
  };
}
