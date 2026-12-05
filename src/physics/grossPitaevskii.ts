import { clampFinite, finiteOr } from './mathUtils';

export type GPETrapType = 'harmonic' | 'doubleWell' | 'opticalLattice';
export type GPEMode = 'imaginaryTime' | 'realTime';
export type GPERealTimeScenario =
  | 'quench'
  | 'darkSoliton'
  | 'brightSoliton'
  | 'interference'
  | 'doubleSlit';

export interface GPEParams {
  /** Number of spatial grid points (power of 2, default 256) */
  gridSize: number;
  /** Spatial domain half-width L/2 (domain is [-halfWidth, halfWidth)) */
  halfWidth: number;
  /** Nonlinear interaction strength g (g > 0 repulsive, g < 0 attractive) */
  interactionG: number;
  /** Trap harmonic frequency omega */
  omega: number;
  /** Barrier height V_b for double well or lattice depth V_0 for optical lattice */
  barrierOrDepth: number;
  /** Barrier width w_b (doubleWell) or lattice wavenumber k_L (opticalLattice) */
  widthOrKL: number;
  /** Trap type */
  trapType: GPETrapType;
  /** Evolution mode */
  mode: GPEMode;
  /** Real-time scenario preset */
  scenario: GPERealTimeScenario;
  /** Time step dt (real time) or dtau (imaginary time) */
  dt: number;
}

export interface GPEState {
  re: Float64Array;
  im: Float64Array;
  x: Float64Array;
  k: Float64Array;
  potential: Float64Array;
  dx: number;
  t: number;
  stepCount?: number;
}

export interface GPEDiagnostics {
  t: number;
  stepCount: number;
  norm: number;
  kineticEnergy: number;
  potentialEnergy: number;
  interactionEnergy: number;
  totalEnergy: number;
  chemicalPotential: number;
  peakDensity: number;
  rmsWidth: number;
  /** Bogoliubov speed of sound c_s = sqrt(g * n_0 / (hbar * m)) in natural units (0 if g <= 0) */
  soundSpeed: number;
  /** BEC healing length xi = hbar / sqrt(2 * m * g * n_0) in natural units (Infinity if g <= 0) */
  healingLength: number;
}

export const DEFAULT_GPE_PARAMS: GPEParams = {
  gridSize: 256,
  halfWidth: 12.0,
  interactionG: 12.0,
  omega: 1.0,
  barrierOrDepth: 4.5,
  widthOrKL: 1.6,
  trapType: 'harmonic',
  mode: 'imaginaryTime',
  scenario: 'quench',
  dt: 0.015,
};

function nearestPowerOfTwo(n: number): number {
  const clamped = Math.max(32, Math.min(1024, Math.round(finiteOr(n, 256))));
  let p = 1;
  while (p * 2 <= clamped) p *= 2;
  return p;
}

export function sanitizeGPEParams(params: GPEParams): GPEParams {
  return {
    gridSize: nearestPowerOfTwo(params.gridSize),
    halfWidth: clampFinite(params.halfWidth, 4, 30, 12.0),
    interactionG: clampFinite(params.interactionG, -25, 60, 12.0),
    omega: clampFinite(params.omega, 0.05, 4.0, 1.0),
    barrierOrDepth: clampFinite(params.barrierOrDepth, 0, 25, 4.5),
    widthOrKL: clampFinite(params.widthOrKL, 0.25, 6.0, 1.6),
    trapType: params.trapType,
    mode: params.mode,
    scenario: params.scenario,
    dt: clampFinite(params.dt, 1e-4, 0.08, 0.015),
  };
}

/**
 * In-place radix-2 Cooley-Tukey Fast Fourier Transform (FFT / IFFT).
 * Length N must be a power of 2.
 */
export function fftInPlace(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  if (n <= 1 || (n & (n - 1)) !== 0) {
    throw new Error(`FFT length must be a power of 2, got ${n}`);
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      const ti = im[i];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = tr;
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < halfLen; j++) {
        const evenIdx = i + j;
        const oddIdx = evenIdx + halfLen;

        const oddRe = re[oddIdx];
        const oddIm = im[oddIdx];
        const tRe = wRe * oddRe - wIm * oddIm;
        const tIm = wRe * oddIm + wIm * oddRe;

        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;

        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/**
 * Evaluate external trapping potential V(x).
 */
export function evaluateTrapPotential(x: number, params: GPEParams): number {
  const harmonic = 0.5 * params.omega * params.omega * x * x;
  switch (params.trapType) {
    case 'harmonic':
      return harmonic;
    case 'doubleWell': {
      const w = Math.max(0.25, params.widthOrKL);
      return harmonic + params.barrierOrDepth * Math.exp(-(x * x) / (2 * w * w));
    }
    case 'opticalLattice': {
      const s = Math.sin(params.widthOrKL * x);
      return 0.25 * harmonic + params.barrierOrDepth * s * s;
    }
    default:
      return harmonic;
  }
}

/**
 * Build spatial grid x, FFT frequency grid k, and potential array V(x).
 */
export function buildGPEGrid(rawParams: GPEParams): {
  x: Float64Array;
  k: Float64Array;
  potential: Float64Array;
  dx: number;
} {
  const params = sanitizeGPEParams(rawParams);
  const n = params.gridSize;
  const L = 2 * params.halfWidth;
  const dx = L / n;
  const dk = (2 * Math.PI) / L;

  const x = new Float64Array(n);
  const k = new Float64Array(n);
  const potential = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    x[i] = -params.halfWidth + i * dx;
    k[i] = i <= n / 2 ? i * dk : (i - n) * dk;
    potential[i] = evaluateTrapPotential(x[i], params);
  }

  return { x, k, potential, dx };
}

function normalizeWavefunction(re: Float64Array, im: Float64Array, dx: number): void {
  let normSq = 0;
  for (let i = 0; i < re.length; i++) {
    if (!Number.isFinite(re[i]) || !Number.isFinite(im[i])) {
      re[i] = 0;
      im[i] = 0;
    } else {
      normSq += (re[i] * re[i] + im[i] * im[i]) * dx;
    }
  }
  if (!Number.isFinite(normSq) || normSq <= 1e-18) {
    // Fallback Gaussian
    const n = re.length;
    for (let i = 0; i < n; i++) {
      const u = (i - n / 2) * dx;
      re[i] = Math.exp(-0.5 * u * u);
      im[i] = 0;
    }
    normalizeWavefunction(re, im, dx);
    return;
  }
  const invNorm = 1 / Math.sqrt(normSq);
  for (let i = 0; i < re.length; i++) {
    re[i] *= invNorm;
    im[i] *= invNorm;
  }
}

/**
 * Initialize wavefunction psi(x, 0) for either imaginary-time ground state search
 * or a specific real-time dynamics scenario.
 */
export function createInitialGPEState(rawParams: GPEParams): GPEState {
  const params = sanitizeGPEParams(rawParams);
  const { x, k, potential, dx } = buildGPEGrid(params);
  const n = params.gridSize;
  const re = new Float64Array(n);
  const im = new Float64Array(n);

  if (params.mode === 'imaginaryTime') {
    for (let i = 0; i < n; i++) {
      const xi = x[i];
      if (params.trapType === 'doubleWell') {
        re[i] = Math.exp(-0.35 * (xi - 1.5) * (xi - 1.5)) + Math.exp(-0.35 * (xi + 1.5) * (xi + 1.5));
      } else {
        re[i] = Math.exp(-0.25 * params.omega * xi * xi);
      }
      im[i] = 0;
    }
    normalizeWavefunction(re, im, dx);
    return { re, im, x, k, potential, dx, t: 0, stepCount: 0 };
  }

  // Real-time dynamics initialization
  switch (params.scenario) {
    case 'quench': {
      // Displaced condensate ground-like Gaussian ready for dipole + breathing oscillation
      const x0 = 2.0;
      const width = Math.max(0.7, 1.2 / Math.sqrt(params.omega));
      for (let i = 0; i < n; i++) {
        const u = (x[i] - x0) / width;
        re[i] = Math.exp(-0.5 * u * u);
        im[i] = 0;
      }
      break;
    }
    case 'darkSoliton': {
      // Background Thomas-Fermi-like envelope with a tanh dark soliton notch & pi phase jump
      const width = 3.2 / Math.sqrt(Math.max(0.2, params.omega));
      const xiSoliton = 0.65;
      const x0 = -0.8;
      for (let i = 0; i < n; i++) {
        const xi = x[i];
        const env = Math.exp(-(xi * xi) / (2 * width * width));
        const notch = Math.tanh((xi - x0) / xiSoliton);
        // Slight velocity v=0.25 gives complex core i*v
        re[i] = env * notch;
        im[i] = env * 0.25;
      }
      break;
    }
    case 'brightSoliton': {
      // Sech bright soliton with momentum kick k0 = 1.4
      const ampWidth = 1.1;
      const x0 = -3.0;
      const k0 = 1.4;
      for (let i = 0; i < n; i++) {
        const u = (x[i] - x0) / ampWidth;
        const env = 1 / Math.cosh(u);
        const phase = k0 * x[i];
        re[i] = env * Math.cos(phase);
        im[i] = env * Math.sin(phase);
      }
      break;
    }
    case 'interference': {
      // Two coherent BEC clouds separated at +/- 2.8 releasing into interference fringes
      const sep = 2.8;
      for (let i = 0; i < n; i++) {
        const xi = x[i];
        const left = Math.exp(-0.5 * (xi + sep) * (xi + sep));
        const right = Math.exp(-0.5 * (xi - sep) * (xi - sep));
        // Slight relative inward kick + phase difference
        re[i] = left * Math.cos(0.45 * xi) + right * Math.cos(-0.45 * xi);
        im[i] = left * Math.sin(0.45 * xi) + right * Math.sin(-0.45 * xi);
      }
      break;
    }
    case 'doubleSlit': {
      // Double-slit matter-wave diffraction: two narrow coherent Gaussian slits at +/- 1.8
      const slitSep = 1.8;
      const slitWidth = 0.42;
      for (let i = 0; i < n; i++) {
        const xi = x[i];
        const s1 = Math.exp(-((xi + slitSep) * (xi + slitSep)) / (2 * slitWidth * slitWidth));
        const s2 = Math.exp(-((xi - slitSep) * (xi - slitSep)) / (2 * slitWidth * slitWidth));
        re[i] = s1 + s2;
        im[i] = 0;
      }
      break;
    }
  }

  normalizeWavefunction(re, im, dx);

  // For matter-wave interference/double-slit expansion, use shallow release trap so fringes expand cleanly
  if (
    (params.scenario === 'interference' && params.trapType === 'doubleWell') ||
    params.scenario === 'doubleSlit'
  ) {
    const trapScale = params.scenario === 'doubleSlit' ? 0.02 : 0.08;
    for (let i = 0; i < n; i++) {
      potential[i] = trapScale * params.omega * params.omega * x[i] * x[i];
    }
  }

  return { re, im, x, k, potential, dx, t: 0, stepCount: 0 };
}

/**
 * Advance the 1D GPE by one Strang split-step Fourier time step (real or imaginary time).
 * Reuses internal arrays for clean real-time interactive performance.
 */
export function stepGPE(state: GPEState, rawParams: GPEParams): GPEState {
  const params = sanitizeGPEParams(rawParams);
  const n = state.re.length;
  const re = new Float64Array(state.re);
  const im = new Float64Array(state.im);
  const { k, potential, dx } = state;
  const dt = params.dt;
  const g = params.interactionG;
  const isImag = params.mode === 'imaginaryTime';

  // 1. Half-step potential + nonlinear interaction
  for (let i = 0; i < n; i++) {
    const density = re[i] * re[i] + im[i] * im[i];
    const vEff = potential[i] + g * density;
    if (isImag) {
      const factor = Math.exp(clampFinite(-0.5 * dt * vEff, -20, 20, 0));
      re[i] *= factor;
      im[i] *= factor;
    } else {
      const phase = -0.5 * dt * vEff;
      const c = Math.cos(phase);
      const s = Math.sin(phase);
      const r0 = re[i];
      const i0 = im[i];
      re[i] = r0 * c - i0 * s;
      im[i] = r0 * s + i0 * c;
    }
  }

  // 2. Full-step kinetic energy in Fourier space
  fftInPlace(re, im, false);
  for (let i = 0; i < n; i++) {
    const kin = 0.5 * k[i] * k[i];
    if (isImag) {
      const factor = Math.exp(clampFinite(-dt * kin, -40, 0, 0));
      re[i] *= factor;
      im[i] *= factor;
    } else {
      const phase = -dt * kin;
      const c = Math.cos(phase);
      const s = Math.sin(phase);
      const r0 = re[i];
      const i0 = im[i];
      re[i] = r0 * c - i0 * s;
      im[i] = r0 * s + i0 * c;
    }
  }
  fftInPlace(re, im, true);

  // 3. Second half-step potential + nonlinear interaction
  for (let i = 0; i < n; i++) {
    const density = re[i] * re[i] + im[i] * im[i];
    const vEff = potential[i] + g * density;
    if (isImag) {
      const factor = Math.exp(clampFinite(-0.5 * dt * vEff, -20, 20, 0));
      re[i] *= factor;
      im[i] *= factor;
    } else {
      const phase = -0.5 * dt * vEff;
      const c = Math.cos(phase);
      const s = Math.sin(phase);
      const r0 = re[i];
      const i0 = im[i];
      re[i] = r0 * c - i0 * s;
      im[i] = r0 * s + i0 * c;
    }
  }

  if (isImag) {
    normalizeWavefunction(re, im, dx);
  }

  return {
    re,
    im,
    x: state.x,
    k: state.k,
    potential: state.potential,
    dx,
    t: state.t + dt,
    stepCount: (state.stepCount ?? 0) + 1,
  };
}

/**
 * Compute norm, kinetic/potential/interaction/total energies, and chemical potential mu.
 */
export function computeGPEDiagnostics(state: GPEState, rawParams: GPEParams): GPEDiagnostics {
  const params = sanitizeGPEParams(rawParams);
  const n = state.re.length;
  const { re, im, x, k, potential, dx } = state;
  const g = params.interactionG;

  let norm = 0;
  let potentialEnergy = 0;
  let interactionEnergy = 0;
  let peakDensity = 0;
  let x2Sum = 0;

  for (let i = 0; i < n; i++) {
    const rho = finiteOr(re[i] * re[i] + im[i] * im[i], 0);
    norm += rho * dx;
    potentialEnergy += potential[i] * rho * dx;
    interactionEnergy += 0.5 * g * rho * rho * dx;
    x2Sum += x[i] * x[i] * rho * dx;
    if (rho > peakDensity) peakDensity = rho;
  }

  // Kinetic energy via Parseval: sum |psi_tilde[j]|^2 * (k[j]^2 / 2) * dx / n
  const kRe = new Float64Array(re);
  const kIm = new Float64Array(im);
  fftInPlace(kRe, kIm, false);
  let kineticEnergy = 0;
  for (let i = 0; i < n; i++) {
    const mag2 = kRe[i] * kRe[i] + kIm[i] * kIm[i];
    kineticEnergy += 0.5 * k[i] * k[i] * mag2 * (dx / n);
  }

  const safeNorm = norm > 1e-12 ? norm : 1;
  const totalEnergy = kineticEnergy + potentialEnergy + interactionEnergy;
  const chemicalPotential = (kineticEnergy + potentialEnergy + 2 * interactionEnergy) / safeNorm;
  const rmsWidth = Math.sqrt(Math.max(0, x2Sum / safeNorm));

  const gn0 = g * peakDensity;
  const soundSpeed = g > 0 && gn0 > 1e-12 ? Math.sqrt(gn0) : 0;
  const healingLength = g > 0 && gn0 > 1e-12 ? 1 / Math.sqrt(2 * gn0) : Infinity;

  return {
    t: finiteOr(state.t, 0),
    stepCount: finiteOr(state.stepCount ?? 0, 0),
    norm: finiteOr(norm, 1),
    kineticEnergy: finiteOr(kineticEnergy, 0),
    potentialEnergy: finiteOr(potentialEnergy, 0),
    interactionEnergy: finiteOr(interactionEnergy, 0),
    totalEnergy: finiteOr(totalEnergy, 0),
    chemicalPotential: finiteOr(chemicalPotential, 0),
    peakDensity: finiteOr(peakDensity, 0),
    rmsWidth: finiteOr(rmsWidth, 0),
    soundSpeed: finiteOr(soundSpeed, 0),
    healingLength: healingLength === Infinity ? Infinity : finiteOr(healingLength, Infinity),
  };
}

/**
 * Compute Thomas-Fermi density profile n_TF(x) = max(0, (mu_TF - V(x)) / g) for g > 0
 * by bisecting mu_TF until integral n_TF(x) dx == 1.
 */
export function computeThomasFermiProfile(
  potential: Float64Array,
  dx: number,
  g: number
): { density: Float64Array; muTF: number } | null {
  if (!Number.isFinite(g) || g <= 0.1) return null;
  const n = potential.length;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (let i = 0; i < n; i++) {
    if (potential[i] < vMin) vMin = potential[i];
    if (potential[i] > vMax) vMax = potential[i];
  }

  let lo = vMin;
  let hi = Math.max(vMax, vMin + 50);

  for (let iter = 0; iter < 50; iter++) {
    const mid = 0.5 * (lo + hi);
    let integral = 0;
    for (let i = 0; i < n; i++) {
      if (mid > potential[i]) {
        integral += ((mid - potential[i]) / g) * dx;
      }
    }
    if (integral < 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const muTF = 0.5 * (lo + hi);
  const density = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    density[i] = muTF > potential[i] ? (muTF - potential[i]) / g : 0;
  }
  return { density, muTF };
}
