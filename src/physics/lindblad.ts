import { clampFinite, complex, finiteOr, type Complex } from './mathUtils';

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
