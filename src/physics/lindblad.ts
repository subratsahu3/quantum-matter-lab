import { clampFinite, complex, finiteOr, type Complex } from './mathUtils';
import { solveSymmetricJacobi } from './topology';

export interface LindbladParams {
  /** Detuning Δ (rad/s or dimensionless frequency units) */
  detuning: number;
  /** Rabi drive amplitude Ω */
  rabiFreq: number;
  /** Energy relaxation time T1 (> 0, or Infinity for no T1 decay) */
  t1: number;
  /** Pure dephasing time T_phi (> 0, or Infinity for no pure dephasing) */
  tPhi: number;
  /** Thermal photon/excitation occupation n_th >= 0 */
  nThermal: number;
  /** Integration time step dt */
  dt: number;
}

export interface DensityMatrix2x2 {
  rho00: number;
  rho11: number;
  rho01: Complex;
}

export interface LindbladDiagnostics {
  t: number;
  rho00: number;
  rho11: number;
  coherence: number;
  blochX: number;
  blochY: number;
  blochZ: number;
  trace: number;
  purity: number;
  entropy: number;
}

export type InitialStatePreset = 'ground' | 'excited' | 'plusX' | 'plusY' | 'mixed';

export const DEFAULT_LINDBLAD_PARAMS: LindbladParams = {
  detuning: 0.4,
  rabiFreq: 2.5,
  t1: 8.0,
  tPhi: 10.0,
  nThermal: 0.1,
  dt: 0.025,
};

/**
 * Sanitize and clamp Lindblad solver parameters to safe physical bounds.
 */
export function sanitizeLindbladParams(params: LindbladParams): LindbladParams {
  return {
    detuning: clampFinite(params.detuning, -50, 50, 0),
    rabiFreq: clampFinite(params.rabiFreq, -50, 50, 2.5),
    t1: params.t1 === Infinity ? Infinity : clampFinite(params.t1, 0.05, 1e6, 8.0),
    tPhi: params.tPhi === Infinity ? Infinity : clampFinite(params.tPhi, 0.05, 1e6, 10.0),
    nThermal: clampFinite(params.nThermal, 0, 10, 0),
    dt: clampFinite(params.dt, 1e-4, 0.2, 0.025),
  };
}

/**
 * Create an initial 2x2 density matrix from a named state or Bloch angles.
 */
export function createInitialDensityMatrix(preset: InitialStatePreset): DensityMatrix2x2 {
  switch (preset) {
    case 'ground':
      return { rho00: 1, rho11: 0, rho01: complex(0, 0) };
    case 'excited':
      return { rho00: 0, rho11: 1, rho01: complex(0, 0) };
    case 'plusX':
      return { rho00: 0.5, rho11: 0.5, rho01: complex(0.5, 0) };
    case 'plusY':
      // |+i> = (|0> + i|1>)/sqrt(2) => rho01 = <0|rho|1> = -i/2 => Tr(rho sigma_y) = +1
      return { rho00: 0.5, rho11: 0.5, rho01: complex(0, -0.5) };
    case 'mixed':
      return { rho00: 0.7, rho11: 0.3, rho01: complex(0.15, 0) };
    default:
      return { rho00: 1, rho11: 0, rho01: complex(0, 0) };
  }
}

/**
 * Create an initial density matrix from Bloch vector components (rx, ry, rz).
 */
export function densityFromBloch(rx: number, ry: number, rz: number): DensityMatrix2x2 {
  let x = finiteOr(rx, 0);
  let y = finiteOr(ry, 0);
  let z = finiteOr(rz, 1);
  const norm = Math.hypot(x, y, z);
  if (norm > 1) {
    x /= norm;
    y /= norm;
    z /= norm;
  }
  return {
    rho00: 0.5 * (1 + z),
    rho11: 0.5 * (1 - z),
    rho01: complex(0.5 * x, -0.5 * y),
  };
}

/**
 * Enforce Hermiticity, unit trace (Tr(rho) = 1), and positive semi-definiteness (|r| <= 1).
 */
export function enforcePhysicalDensityMatrix(rho: DensityMatrix2x2): DensityMatrix2x2 {
  let r00 = finiteOr(rho.rho00, 0.5);
  let r11 = finiteOr(rho.rho11, 0.5);
  let re01 = finiteOr(rho.rho01.re, 0);
  let im01 = finiteOr(rho.rho01.im, 0);

  // Normalize trace to 1
  const trace = r00 + r11;
  if (!Number.isFinite(trace) || trace <= 1e-12) {
    return { rho00: 0.5, rho11: 0.5, rho01: complex(0, 0) };
  }
  const invTrace = 1 / trace;
  r00 *= invTrace;
  r11 *= invTrace;
  re01 *= invTrace;
  im01 *= invTrace;

  // Enforce positivity in Bloch ball: rx^2 + ry^2 + rz^2 <= 1
  let rx = 2 * re01;
  let ry = -2 * im01;
  let rz = r00 - r11;
  const rNorm = Math.hypot(rx, ry, rz);
  if (rNorm > 1) {
    const scale = (1 - 1e-12) / rNorm;
    rx *= scale;
    ry *= scale;
    rz *= scale;
    r00 = 0.5 * (1 + rz);
    r11 = 0.5 * (1 - rz);
    re01 = 0.5 * rx;
    im01 = -0.5 * ry;
  }

  // Clamp tiny negative floating-point dust on diagonals
  r00 = clampFinite(r00, 0, 1, 0.5);
  r11 = 1 - r00;

  return {
    rho00: r00,
    rho11: r11,
    rho01: complex(re01, im01),
  };
}

/**
 * Compute RHS d(rho)/dt for the Lindblad master equation:
 * d rho / dt = -i [H, rho] + sum_k gamma_k (L_k rho L_k^dag - 0.5 {L_k^dag L_k, rho})
 *
 * Hamiltonian: H = (Delta/2) sigma_z + (Omega/2) sigma_x
 * Jump operators:
 *   - Amplitude damping (|1> -> |0>): L_1 = sigma_- = |0><1|, rate gamma_1 = 1/T1
 *   - Thermal excitation (|0> -> |1>): L_up = sigma_+ = |1><0|, rate gamma_up = n_th * gamma_1
 *   - Pure dephasing: L_phi = sigma_z, rate gamma_phi = 1/(2*T_phi)
 */
export function computeLindbladDerivative(
  rho: DensityMatrix2x2,
  params: LindbladParams
): DensityMatrix2x2 {
  const { detuning, rabiFreq, t1, tPhi, nThermal } = params;

  const gamma1 = t1 === Infinity || t1 <= 0 ? 0 : 1 / t1;
  const gammaUp = nThermal * gamma1;
  const gammaPhi = tPhi === Infinity || tPhi <= 0 ? 0 : 1 / (2 * tPhi);

  // Unitary commutator: -i [H, rho]
  // H = [[Delta/2, Omega/2], [Omega/2, -Delta/2]]
  // [H, rho]_00 = (Omega/2) * (rho_10 - rho_01) = -i * Omega * Im(rho_01)
  // => (-i [H, rho])_00 = -Omega * Im(rho_01)
  const d00Unitary = -rabiFreq * rho.rho01.im;
  const d11Unitary = -d00Unitary;

  // [H, rho]_01 = Delta * rho_01 + (Omega/2) * (rho_11 - rho_00)
  // => (-i [H, rho])_01 = -i * Delta * rho_01 - i * (Omega/2) * (rho_11 - rho_00)
  //   Re = Delta * Im(rho_01)
  //   Im = -Delta * Re(rho_01) - 0.5 * Omega * (rho_11 - rho_00)
  const d01UnitaryRe = detuning * rho.rho01.im;
  const d01UnitaryIm = -detuning * rho.rho01.re - 0.5 * rabiFreq * (rho.rho11 - rho.rho00);

  // Dissipator contributions:
  // D[sigma_-](rho): d00 = +rho11, d11 = -rho11, d01 = -0.5 * rho01
  // D[sigma_+](rho): d00 = -rho00, d11 = +rho00, d01 = -0.5 * rho01
  // D[sigma_z](rho): d00 = 0, d11 = 0, d01 = -2 * rho01
  const d00Diss = gamma1 * rho.rho11 - gammaUp * rho.rho00;
  const d11Diss = -d00Diss;

  const coherenceDecayRate = 0.5 * (gamma1 + gammaUp) + 2 * gammaPhi;
  const d01DissRe = -coherenceDecayRate * rho.rho01.re;
  const d01DissIm = -coherenceDecayRate * rho.rho01.im;

  return {
    rho00: d00Unitary + d00Diss,
    rho11: d11Unitary + d11Diss,
    rho01: {
      re: d01UnitaryRe + d01DissRe,
      im: d01UnitaryIm + d01DissIm,
    },
  };
}

function addScaledDensity(
  base: DensityMatrix2x2,
  k: DensityMatrix2x2,
  scale: number
): DensityMatrix2x2 {
  return {
    rho00: base.rho00 + scale * k.rho00,
    rho11: base.rho11 + scale * k.rho11,
    rho01: {
      re: base.rho01.re + scale * k.rho01.re,
      im: base.rho01.im + scale * k.rho01.im,
    },
  };
}

/**
 * Advance the density matrix by one RK4 time step and enforce physical invariants.
 */
export function stepLindbladRK4(
  rho: DensityMatrix2x2,
  rawParams: LindbladParams
): DensityMatrix2x2 {
  const params = sanitizeLindbladParams(rawParams);
  const dt = params.dt;

  const k1 = computeLindbladDerivative(rho, params);
  const k2 = computeLindbladDerivative(addScaledDensity(rho, k1, 0.5 * dt), params);
  const k3 = computeLindbladDerivative(addScaledDensity(rho, k2, 0.5 * dt), params);
  const k4 = computeLindbladDerivative(addScaledDensity(rho, k3, dt), params);

  const next: DensityMatrix2x2 = {
    rho00: rho.rho00 + (dt / 6) * (k1.rho00 + 2 * k2.rho00 + 2 * k3.rho00 + k4.rho00),
    rho11: rho.rho11 + (dt / 6) * (k1.rho11 + 2 * k2.rho11 + 2 * k3.rho11 + k4.rho11),
    rho01: {
      re: rho.rho01.re + (dt / 6) * (k1.rho01.re + 2 * k2.rho01.re + 2 * k3.rho01.re + k4.rho01.re),
      im: rho.rho01.im + (dt / 6) * (k1.rho01.im + 2 * k2.rho01.im + 2 * k3.rho01.im + k4.rho01.im),
    },
  };

  return enforcePhysicalDensityMatrix(next);
}

/**
 * Compute Bloch vector, trace, purity Tr(rho^2), and von Neumann entropy S(rho) in bits.
 */
export function computeLindbladDiagnostics(
  rho: DensityMatrix2x2,
  t: number
): LindbladDiagnostics {
  const safeRho = enforcePhysicalDensityMatrix(rho);
  const blochX = clampFinite(2 * safeRho.rho01.re, -1, 1, 0);
  const blochY = clampFinite(-2 * safeRho.rho01.im, -1, 1, 0);
  const blochZ = clampFinite(safeRho.rho00 - safeRho.rho11, -1, 1, 0);
  const rMag = Math.min(1, Math.hypot(blochX, blochY, blochZ));

  const trace = safeRho.rho00 + safeRho.rho11;
  const purity = clampFinite(0.5 * (1 + rMag * rMag), 0.5, 1, 1);

  const l1 = 0.5 * (1 + rMag);
  const l2 = 0.5 * (1 - rMag);
  let entropy = 0;
  if (l1 > 1e-12) entropy -= l1 * Math.log2(l1);
  if (l2 > 1e-12) entropy -= l2 * Math.log2(l2);
  entropy = clampFinite(entropy, 0, 1, 0);

  return {
    t: finiteOr(t, 0),
    rho00: safeRho.rho00,
    rho11: safeRho.rho11,
    coherence: Math.hypot(safeRho.rho01.re, safeRho.rho01.im),
    blochX,
    blochY,
    blochZ,
    trace,
    purity,
    entropy,
  };
}

/**
 * Simulate a full trajectory for batch analysis or unit verification.
 */
export function simulateLindbladTrajectory(
  initial: DensityMatrix2x2,
  params: LindbladParams,
  steps: number
): { finalState: DensityMatrix2x2; history: LindbladDiagnostics[] } {
  const safeParams = sanitizeLindbladParams(params);
  const nSteps = Math.max(0, Math.min(50000, Math.floor(steps)));
  let state = enforcePhysicalDensityMatrix(initial);
  const history: LindbladDiagnostics[] = [computeLindbladDiagnostics(state, 0)];

  for (let i = 1; i <= nSteps; i++) {
    state = stepLindbladRK4(state, safeParams);
    history.push(computeLindbladDiagnostics(state, i * safeParams.dt));
  }

  return { finalState: state, history };
}

// ============================================================================
// Two-Qubit (4x4 Density Matrix) Open Quantum System & Entanglement Dynamics
// ============================================================================

export type TwoQubitPreset =
  | 'bellPhiPlus'
  | 'bellPsiPlus'
  | 'bellPhiMinus'
  | 'esdAsymmetric'
  | 'werner'
  | 'separablePlus';

export interface TwoQubitParams {
  /** Qubit A detuning Δ_A */
  detuningA: number;
  /** Qubit B detuning Δ_B */
  detuningB: number;
  /** Shared local Rabi drive amplitude Ω */
  rabiFreq: number;
  /** Flip-flop exchange coupling J (|01> <-> |10>) */
  couplingJ: number;
  /** Local energy relaxation T1 for each qubit */
  t1: number;
  /** Local pure dephasing T_phi for each qubit */
  tPhi: number;
  /** Thermal bath occupation n_th >= 0 */
  nThermal: number;
  /** Integration time step dt */
  dt: number;
}

export interface DensityMatrix4x4 {
  /** Row-major 4x4 real parts in basis {|00>, |01>, |10>, |11>} */
  re: Float64Array;
  /** Row-major 4x4 imaginary parts */
  im: Float64Array;
}

export interface TwoQubitDiagnostics {
  t: number;
  /** Populations rho_00,00 .. rho_11,11 */
  p00: number;
  p01: number;
  p10: number;
  p11: number;
  /** Wootters Concurrence C(rho) in [0, 1] */
  concurrence: number;
  /** Peres-Horodecki Negativity N(rho) in [0, 0.5] */
  negativity: number;
  /** Fidelity <Phi+|rho|Phi+> in [0, 1] */
  bellPhiPlusFidelity: number;
  /** Coherence magnitude 2 * max(|rho_00,11|, |rho_01,10|) in [0, 1] */
  bellCoherence: number;
  /** Trace Tr(rho) */
  trace: number;
  /** Purity Tr(rho^2) in [0.25, 1] */
  purity: number;
  /** von Neumann entropy S(rho) in bits in [0, 2] */
  entropy: number;
}

export const DEFAULT_TWO_QUBIT_PARAMS: TwoQubitParams = {
  detuningA: 0.0,
  detuningB: 0.0,
  rabiFreq: 0.0,
  couplingJ: 0.0,
  t1: 5.0,
  tPhi: 8.0,
  nThermal: 0.25,
  dt: 0.025,
};

export function sanitizeTwoQubitParams(params: TwoQubitParams): TwoQubitParams {
  return {
    detuningA: clampFinite(params.detuningA, -50, 50, 0),
    detuningB: clampFinite(params.detuningB, -50, 50, 0),
    rabiFreq: clampFinite(params.rabiFreq, -50, 50, 0),
    couplingJ: clampFinite(params.couplingJ, -50, 50, 0),
    t1: params.t1 === Infinity ? Infinity : clampFinite(params.t1, 0.05, 1e6, 5.0),
    tPhi: params.tPhi === Infinity ? Infinity : clampFinite(params.tPhi, 0.05, 1e6, 8.0),
    nThermal: clampFinite(params.nThermal, 0, 10, 0.25),
    dt: clampFinite(params.dt, 1e-4, 0.2, 0.025),
  };
}

function empty4x4(): DensityMatrix4x4 {
  return { re: new Float64Array(16), im: new Float64Array(16) };
}

/**
 * Create an initial 4x4 density matrix in computational basis {|00>, |01>, |10>, |11>}.
 */
export function createInitialTwoQubitState(preset: TwoQubitPreset): DensityMatrix4x4 {
  const rho = empty4x4();
  switch (preset) {
    case 'bellPhiPlus':
      // |Phi+> = (|00> + |11>)/sqrt(2)
      rho.re[0] = 0.5;
      rho.re[3] = 0.5;
      rho.re[12] = 0.5;
      rho.re[15] = 0.5;
      break;
    case 'bellPhiMinus':
      // |Phi-> = (|00> - |11>)/sqrt(2)
      rho.re[0] = 0.5;
      rho.re[3] = -0.5;
      rho.re[12] = -0.5;
      rho.re[15] = 0.5;
      break;
    case 'bellPsiPlus':
      // |Psi+> = (|01> + |10>)/sqrt(2)
      rho.re[5] = 0.5;
      rho.re[6] = 0.5;
      rho.re[9] = 0.5;
      rho.re[10] = 0.5;
      break;
    case 'esdAsymmetric': {
      // Classic Yu-Eberly ESD state: sqrt(0.2)|00> + sqrt(0.8)|11>
      // Exhibits finite-time Entanglement Sudden Death even at T=0 (n_th = 0)
      const a = Math.sqrt(0.2);
      const b = Math.sqrt(0.8);
      rho.re[0] = 0.2;
      rho.re[3] = a * b;
      rho.re[12] = a * b;
      rho.re[15] = 0.8;
      break;
    }
    case 'werner': {
      // Werner state: p |Phi+><Phi+| + (1-p)/4 * I_4 with p = 0.82
      const p = 0.82;
      const iso = (1 - p) / 4;
      rho.re[0] = 0.5 * p + iso;
      rho.re[5] = iso;
      rho.re[10] = iso;
      rho.re[15] = 0.5 * p + iso;
      rho.re[3] = 0.5 * p;
      rho.re[12] = 0.5 * p;
      break;
    }
    case 'separablePlus': {
      // |++><++| = 1/4 all-ones matrix
      for (let i = 0; i < 16; i++) {
        rho.re[i] = 0.25;
      }
      break;
    }
    default:
      rho.re[0] = 1;
      break;
  }
  return rho;
}

/**
 * Exact eigendecomposition of a 4x4 complex Hermitian matrix via 8x8 real symmetric Jacobi embedding.
 * Returns 4 real eigenvalues sorted ascending and 4 orthonormal complex eigenvectors (columns).
 */
function eigHermitian4x4(
  re: Float64Array,
  im: Float64Array
): {
  eigenvalues: number[];
  vecRe: Float64Array;
  vecIm: Float64Array;
} {
  const sym = new Float64Array(64);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      // Symmetrize Hermitian part defensively
      const a = 0.5 * (finiteOr(re[r * 4 + c], 0) + finiteOr(re[c * 4 + r], 0));
      const b = 0.5 * (finiteOr(im[r * 4 + c], 0) - finiteOr(im[c * 4 + r], 0));
      sym[r * 8 + c] = a;
      sym[r * 8 + (4 + c)] = -b;
      sym[(4 + r) * 8 + c] = b;
      sym[(4 + r) * 8 + (4 + c)] = a;
    }
  }

  const { eigenvalues: rawEigs, eigenvectors: rawVecs } = solveSymmetricJacobi(sym, 8, 50);

  const vecRe = new Float64Array(16);
  const vecIm = new Float64Array(16);
  const eigenvalues: number[] = [];
  let accepted = 0;

  // Extract 4 complex-orthonormal eigenvectors via Modified Gram-Schmidt on the 8 real columns
  for (let col = 0; col < 8 && accepted < 4; col++) {
    const uRe = new Float64Array(4);
    const uIm = new Float64Array(4);
    for (let r = 0; r < 4; r++) {
      uRe[r] = rawVecs[r * 8 + col];
      uIm[r] = rawVecs[(4 + r) * 8 + col];
    }

    for (let prev = 0; prev < accepted; prev++) {
      let dotRe = 0;
      let dotIm = 0;
      for (let r = 0; r < 4; r++) {
        const pRe = vecRe[r * 4 + prev];
        const pIm = vecIm[r * 4 + prev];
        dotRe += pRe * uRe[r] + pIm * uIm[r];
        dotIm += pRe * uIm[r] - pIm * uRe[r];
      }
      for (let r = 0; r < 4; r++) {
        const pRe = vecRe[r * 4 + prev];
        const pIm = vecIm[r * 4 + prev];
        uRe[r] -= dotRe * pRe - dotIm * pIm;
        uIm[r] -= dotRe * pIm + dotIm * pRe;
      }
    }

    let norm2 = 0;
    for (let r = 0; r < 4; r++) {
      norm2 += uRe[r] * uRe[r] + uIm[r] * uIm[r];
    }
    if (norm2 > 0.05) {
      const inv = 1 / Math.sqrt(norm2);
      for (let r = 0; r < 4; r++) {
        vecRe[r * 4 + accepted] = uRe[r] * inv;
        vecIm[r * 4 + accepted] = uIm[r] * inv;
      }
      eigenvalues.push(rawEigs[col]);
      accepted += 1;
    }
  }

  // Fallback if degenerate threshold missed a vector
  while (accepted < 4) {
    eigenvalues.push(rawEigs[Math.min(7, accepted * 2)]);
    vecRe[accepted * 4 + accepted] = 1;
    accepted += 1;
  }

  return { eigenvalues, vecRe, vecIm };
}

/**
 * Enforce Hermiticity, unit trace, and positive semi-definiteness on a 4x4 density matrix.
 */
export function enforcePhysicalDensityMatrix4x4(rho: DensityMatrix4x4): DensityMatrix4x4 {
  const { eigenvalues, vecRe, vecIm } = eigHermitian4x4(rho.re, rho.im);
  const clamped = eigenvalues.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const sum = clamped.reduce((acc, v) => acc + v, 0);

  if (!Number.isFinite(sum) || sum <= 1e-12) {
    const fallback = empty4x4();
    fallback.re[0] = 0.25;
    fallback.re[5] = 0.25;
    fallback.re[10] = 0.25;
    fallback.re[15] = 0.25;
    return fallback;
  }

  const out = empty4x4();
  for (let k = 0; k < 4; k++) {
    const w = clamped[k] / sum;
    if (w <= 0) continue;
    for (let r = 0; r < 4; r++) {
      const vrRe = vecRe[r * 4 + k];
      const vrIm = vecIm[r * 4 + k];
      for (let c = 0; c < 4; c++) {
        const vcRe = vecRe[c * 4 + k];
        const vcIm = vecIm[c * 4 + k];
        // w * v_r * conj(v_c)
        out.re[r * 4 + c] += w * (vrRe * vcRe + vrIm * vcIm);
        out.im[r * 4 + c] += w * (vrIm * vcRe - vrRe * vcIm);
      }
    }
  }
  return out;
}

// Sparse real 4x4 jump operators: list of [row, col, val]
type SparseOp = Array<[number, number, number]>;

const OP_SIGMA_MINUS_A: SparseOp = [
  [0, 2, 1],
  [1, 3, 1],
];
const OP_SIGMA_MINUS_B: SparseOp = [
  [0, 1, 1],
  [2, 3, 1],
];
const OP_SIGMA_PLUS_A: SparseOp = [
  [2, 0, 1],
  [3, 1, 1],
];
const OP_SIGMA_PLUS_B: SparseOp = [
  [1, 0, 1],
  [3, 2, 1],
];
const OP_SIGMA_Z_A: SparseOp = [
  [0, 0, 1],
  [1, 1, 1],
  [2, 2, -1],
  [3, 3, -1],
];
const OP_SIGMA_Z_B: SparseOp = [
  [0, 0, 1],
  [1, 1, -1],
  [2, 2, 1],
  [3, 3, -1],
];

function applyDissipatorRealOp(
  dRe: Float64Array,
  dIm: Float64Array,
  rhoRe: Float64Array,
  rhoIm: Float64Array,
  op: SparseOp,
  rate: number
): void {
  if (rate <= 0) return;

  // Dense 4x4 for simplicity and guaranteed correctness
  const lMat = new Float64Array(16);
  const ltdMat = new Float64Array(16);
  for (const [r, c, v] of op) {
    lMat[r * 4 + c] = v;
  }
  // L^T L
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let s = 0;
      for (let k = 0; k < 4; k++) {
        s += lMat[k * 4 + i] * lMat[k * 4 + j];
      }
      ltdMat[i * 4 + j] = s;
    }
  }

  // L rho L^T - 0.5 (L^T L rho + rho L^T L)
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let jumpRe = 0;
      let jumpIm = 0;
      for (let a = 0; a < 4; a++) {
        const lia = lMat[i * 4 + a];
        if (lia === 0) continue;
        for (let b = 0; b < 4; b++) {
          const ljb = lMat[j * 4 + b];
          if (ljb === 0) continue;
          jumpRe += lia * rhoRe[a * 4 + b] * ljb;
          jumpIm += lia * rhoIm[a * 4 + b] * ljb;
        }
      }

      let antiRe = 0;
      let antiIm = 0;
      for (let k = 0; k < 4; k++) {
        const m1 = ltdMat[i * 4 + k];
        if (m1 !== 0) {
          antiRe += m1 * rhoRe[k * 4 + j];
          antiIm += m1 * rhoIm[k * 4 + j];
        }
        const m2 = ltdMat[k * 4 + j];
        if (m2 !== 0) {
          antiRe += rhoRe[i * 4 + k] * m2;
          antiIm += rhoIm[i * 4 + k] * m2;
        }
      }

      const idx = i * 4 + j;
      dRe[idx] += rate * (jumpRe - 0.5 * antiRe);
      dIm[idx] += rate * (jumpIm - 0.5 * antiIm);
    }
  }
}

/**
 * Compute RHS d(rho)/dt for the two-qubit Lindblad master equation.
 */
export function computeTwoQubitDerivative(
  rho: DensityMatrix4x4,
  params: TwoQubitParams
): DensityMatrix4x4 {
  const { detuningA, detuningB, rabiFreq, couplingJ, t1, tPhi, nThermal } = params;
  const gamma1 = t1 === Infinity || t1 <= 0 ? 0 : 1 / t1;
  const gammaUp = nThermal * gamma1;
  const gammaPhi = tPhi === Infinity || tPhi <= 0 ? 0 : 1 / (2 * tPhi);

  // Build real symmetric 4x4 Hamiltonian H
  const h = new Float64Array(16);
  h[0] = 0.5 * (detuningA + detuningB);
  h[5] = 0.5 * (detuningA - detuningB);
  h[10] = 0.5 * (-detuningA + detuningB);
  h[15] = -0.5 * (detuningA + detuningB);

  if (rabiFreq !== 0) {
    const halfOm = 0.5 * rabiFreq;
    // sigma_x (x) I: 0<->2, 1<->3
    h[2] += halfOm;
    h[8] += halfOm;
    h[7] += halfOm;
    h[13] += halfOm;
    // I (x) sigma_x: 0<->1, 2<->3
    h[1] += halfOm;
    h[4] += halfOm;
    h[11] += halfOm;
    h[14] += halfOm;
  }

  if (couplingJ !== 0) {
    // J (sigma_+ sigma_- + sigma_- sigma_+): 1<->2
    h[6] += couplingJ;
    h[9] += couplingJ;
  }

  const dRe = new Float64Array(16);
  const dIm = new Float64Array(16);

  // Unitary commutator: -i (H rho - rho H)
  // For real H: (-i [H, rho])_ij = sum_k (H_ik Im(rho_kj) - Im(rho_ik) H_kj) + i * sum_k (-(H_ik Re(rho_kj) - Re(rho_ik) H_kj))
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let commRe = 0;
      let commIm = 0;
      for (let k = 0; k < 4; k++) {
        const hik = h[i * 4 + k];
        const hkj = h[k * 4 + j];
        commRe += hik * rho.re[k * 4 + j] - rho.re[i * 4 + k] * hkj;
        commIm += hik * rho.im[k * 4 + j] - rho.im[i * 4 + k] * hkj;
      }
      const idx = i * 4 + j;
      dRe[idx] = commIm;
      dIm[idx] = -commRe;
    }
  }

  // Local T1, thermal excitation, and pure dephasing on both qubits
  applyDissipatorRealOp(dRe, dIm, rho.re, rho.im, OP_SIGMA_MINUS_A, gamma1);
  applyDissipatorRealOp(dRe, dIm, rho.re, rho.im, OP_SIGMA_MINUS_B, gamma1);
  applyDissipatorRealOp(dRe, dIm, rho.re, rho.im, OP_SIGMA_PLUS_A, gammaUp);
  applyDissipatorRealOp(dRe, dIm, rho.re, rho.im, OP_SIGMA_PLUS_B, gammaUp);
  applyDissipatorRealOp(dRe, dIm, rho.re, rho.im, OP_SIGMA_Z_A, gammaPhi);
  applyDissipatorRealOp(dRe, dIm, rho.re, rho.im, OP_SIGMA_Z_B, gammaPhi);

  return { re: dRe, im: dIm };
}

function addScaled4x4(
  base: DensityMatrix4x4,
  k: DensityMatrix4x4,
  scale: number
): DensityMatrix4x4 {
  const re = new Float64Array(16);
  const im = new Float64Array(16);
  for (let i = 0; i < 16; i++) {
    re[i] = base.re[i] + scale * k.re[i];
    im[i] = base.im[i] + scale * k.im[i];
  }
  return { re, im };
}

/**
 * Advance two-qubit density matrix by one RK4 time step and enforce physical invariants.
 */
export function stepTwoQubitRK4(
  rho: DensityMatrix4x4,
  rawParams: TwoQubitParams
): DensityMatrix4x4 {
  const params = sanitizeTwoQubitParams(rawParams);
  const dt = params.dt;

  const k1 = computeTwoQubitDerivative(rho, params);
  const k2 = computeTwoQubitDerivative(addScaled4x4(rho, k1, 0.5 * dt), params);
  const k3 = computeTwoQubitDerivative(addScaled4x4(rho, k2, 0.5 * dt), params);
  const k4 = computeTwoQubitDerivative(addScaled4x4(rho, k3, dt), params);

  const re = new Float64Array(16);
  const im = new Float64Array(16);
  for (let i = 0; i < 16; i++) {
    re[i] = rho.re[i] + (dt / 6) * (k1.re[i] + 2 * k2.re[i] + 2 * k3.re[i] + k4.re[i]);
    im[i] = rho.im[i] + (dt / 6) * (k1.im[i] + 2 * k2.im[i] + 2 * k3.im[i] + k4.im[i]);
  }

  return enforcePhysicalDensityMatrix4x4({ re, im });
}

/**
 * Compute exact Wootters Concurrence C(rho) in [0, 1] using Hermitian M = sqrt(rho) rho_tilde sqrt(rho).
 */
export function computeWoottersConcurrence(rho: DensityMatrix4x4): number {
  const { eigenvalues, vecRe, vecIm } = eigHermitian4x4(rho.re, rho.im);

  // Build sqrt(rho)
  const sqrtRe = new Float64Array(16);
  const sqrtIm = new Float64Array(16);
  for (let k = 0; k < 4; k++) {
    const s = eigenvalues[k] > 0 ? Math.sqrt(eigenvalues[k]) : 0;
    if (s <= 0) continue;
    for (let r = 0; r < 4; r++) {
      const vrRe = vecRe[r * 4 + k];
      const vrIm = vecIm[r * 4 + k];
      for (let c = 0; c < 4; c++) {
        const vcRe = vecRe[c * 4 + k];
        const vcIm = vecIm[c * 4 + k];
        sqrtRe[r * 4 + c] += s * (vrRe * vcRe + vrIm * vcIm);
        sqrtIm[r * 4 + c] += s * (vrIm * vcRe - vrRe * vcIm);
      }
    }
  }

  // Spin-flipped matrix rho_tilde = (sigma_y (x) sigma_y) rho* (sigma_y (x) sigma_y)
  // Y2 maps index i -> 3 - i with sign s = [ -1, +1, +1, -1 ]
  const ySign = [-1, 1, 1, -1];
  const tildeRe = new Float64Array(16);
  const tildeIm = new Float64Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const si = 3 - i;
      const sj = 3 - j;
      const sign = ySign[i] * ySign[j];
      tildeRe[i * 4 + j] = sign * rho.re[si * 4 + sj];
      tildeIm[i * 4 + j] = -sign * rho.im[si * 4 + sj];
    }
  }

  // Temp = sqrt(rho) * tilde_rho
  const tmpRe = new Float64Array(16);
  const tmpIm = new Float64Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let sRe = 0;
      let sIm = 0;
      for (let k = 0; k < 4; k++) {
        const aRe = sqrtRe[i * 4 + k];
        const aIm = sqrtIm[i * 4 + k];
        const bRe = tildeRe[k * 4 + j];
        const bIm = tildeIm[k * 4 + j];
        sRe += aRe * bRe - aIm * bIm;
        sIm += aRe * bIm + aIm * bRe;
      }
      tmpRe[i * 4 + j] = sRe;
      tmpIm[i * 4 + j] = sIm;
    }
  }

  // M = Temp * sqrt(rho) (Hermitian PSD)
  const mRe = new Float64Array(16);
  const mIm = new Float64Array(16);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let sRe = 0;
      let sIm = 0;
      for (let k = 0; k < 4; k++) {
        const aRe = tmpRe[i * 4 + k];
        const aIm = tmpIm[i * 4 + k];
        const bRe = sqrtRe[k * 4 + j];
        const bIm = sqrtIm[k * 4 + j];
        sRe += aRe * bRe - aIm * bIm;
        sIm += aRe * bIm + aIm * bRe;
      }
      mRe[i * 4 + j] = sRe;
      mIm[i * 4 + j] = sIm;
    }
  }

  const { eigenvalues: mu } = eigHermitian4x4(mRe, mIm);
  const lambdas = mu
    .map((v) => (v > 0 ? Math.sqrt(v) : 0))
    .sort((a, b) => b - a);

  const conc = lambdas[0] - lambdas[1] - lambdas[2] - lambdas[3];
  return clampFinite(conc, 0, 1, 0);
}

/**
 * Compute Peres-Horodecki Negativity N(rho) = sum_{nu < 0} |nu| of partial transpose rho^{T_B}.
 */
export function computeNegativity(rho: DensityMatrix4x4): number {
  const ptRe = new Float64Array(16);
  const ptIm = new Float64Array(16);
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 2; j++) {
      for (let k = 0; k < 2; k++) {
        for (let l = 0; l < 2; l++) {
          const dst = (2 * i + j) * 4 + (2 * k + l);
          const src = (2 * i + l) * 4 + (2 * k + j);
          ptRe[dst] = rho.re[src];
          ptIm[dst] = rho.im[src];
        }
      }
    }
  }
  const { eigenvalues } = eigHermitian4x4(ptRe, ptIm);
  let neg = 0;
  for (const ev of eigenvalues) {
    if (ev < 0) neg += -ev;
  }
  return clampFinite(neg, 0, 0.5, 0);
}

/**
 * Compute full two-qubit diagnostics including Wootters Concurrence, Negativity, and Bell Fidelity.
 */
export function computeTwoQubitDiagnostics(
  rho: DensityMatrix4x4,
  t: number
): TwoQubitDiagnostics {
  const { eigenvalues } = eigHermitian4x4(rho.re, rho.im);
  const p00 = clampFinite(rho.re[0], 0, 1, 0);
  const p01 = clampFinite(rho.re[5], 0, 1, 0);
  const p10 = clampFinite(rho.re[10], 0, 1, 0);
  const p11 = clampFinite(rho.re[15], 0, 1, 0);
  const trace = p00 + p01 + p10 + p11;

  let purity = 0;
  let entropy = 0;
  for (const ev of eigenvalues) {
    const l = ev > 0 ? ev : 0;
    purity += l * l;
    if (l > 1e-12) {
      entropy -= l * Math.log2(l);
    }
  }

  const bellPhiPlusFidelity = clampFinite(
    0.5 * (p00 + p11 + 2 * rho.re[3]),
    0,
    1,
    0
  );
  const coh03 = Math.hypot(rho.re[3], rho.im[3]);
  const coh12 = Math.hypot(rho.re[6], rho.im[6]);
  const bellCoherence = clampFinite(2 * Math.max(coh03, coh12), 0, 1, 0);

  return {
    t: finiteOr(t, 0),
    p00,
    p01,
    p10,
    p11,
    concurrence: computeWoottersConcurrence(rho),
    negativity: computeNegativity(rho),
    bellPhiPlusFidelity,
    bellCoherence,
    trace: finiteOr(trace, 1),
    purity: clampFinite(purity, 0.25, 1, 1),
    entropy: clampFinite(entropy, 0, 2, 0),
  };
}

/**
 * Simulate a full two-qubit Lindblad trajectory for batch analysis or unit tests.
 */
export function simulateTwoQubitTrajectory(
  initial: DensityMatrix4x4,
  params: TwoQubitParams,
  steps: number
): { finalState: DensityMatrix4x4; history: TwoQubitDiagnostics[] } {
  const safeParams = sanitizeTwoQubitParams(params);
  const nSteps = Math.max(0, Math.min(20000, Math.floor(steps)));
  let state = enforcePhysicalDensityMatrix4x4(initial);
  const history: TwoQubitDiagnostics[] = [computeTwoQubitDiagnostics(state, 0)];

  for (let i = 1; i <= nSteps; i++) {
    state = stepTwoQubitRK4(state, safeParams);
    history.push(computeTwoQubitDiagnostics(state, i * safeParams.dt));
  }

  return { finalState: state, history };
}
