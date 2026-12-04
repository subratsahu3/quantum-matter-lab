import { clampFinite, finiteOr } from './mathUtils';

export type SpinExperimentMode = 'rabi' | 'ramsey' | 'hahn' | 'custom';

export interface PulseSegment {
  id: string;
  label: string;
  type: 'pulse' | 'delay';
  /** Duration in normalized time units (e.g. microseconds) */
  duration: number;
  /** Axis phase in degrees for pulse segments (0 = +X, 90 = +Y, 180 = -X, 270 = -Y) */
  phaseDeg: number;
  /** Multiplier on base Rabi frequency Ω_R (1 = nominal Ω_R, 0 for delay) */
  amplitudeScale: number;
}

export interface SpinQubitParams {
  /** Base Larmor detuning Δ */
  detuning: number;
  /** Base Rabi frequency Ω_R */
  rabiFreq: number;
  /** Quasi-static inhomogeneous broadening std dev σ_Δ (gives T2* = sqrt(2)/σ_Δ) */
  sigmaDetuning: number;
  /** Homogeneous irreversible coherence time T2 */
  t2: number;
  /** Total free-evolution delay τ used in Ramsey and Hahn Echo sequences */
  tau: number;
  /** Total simulation window for Rabi mode */
  rabiDuration: number;
  /** Number of points in quasi-static ensemble integration */
  ensembleSize: number;
}

export interface SpinTimePoint {
  t: number;
  p1: number;
  p0: number;
  coherence: number;
  rx: number;
  ry: number;
  rz: number;
  driveX: number;
  driveY: number;
}

export interface DelaySweepPoint {
  tau: number;
  ramseyP1: number;
  ramseyCoherence: number;
  hahnP1: number;
  hahnCoherence: number;
}

export interface ChevronMapData {
  times: number[];
  detunings: number[];
  /** Row-major [detuningIdx * times.length + timeIdx] values in [0, 1] */
  values: Float64Array;
}

export const DEFAULT_SPIN_PARAMS: SpinQubitParams = {
  detuning: 1.5,
  rabiFreq: 4.0,
  sigmaDetuning: 0.9,
  t2: 18.0,
  tau: 3.5,
  rabiDuration: 4.0,
  ensembleSize: 41,
};

export function sanitizeSpinParams(params: SpinQubitParams): SpinQubitParams {
  return {
    detuning: clampFinite(params.detuning, -20, 20, 1.5),
    rabiFreq: clampFinite(params.rabiFreq, 0.2, 20, 4.0),
    sigmaDetuning: clampFinite(params.sigmaDetuning, 0, 10, 0.9),
    t2: params.t2 === Infinity ? Infinity : clampFinite(params.t2, 0.2, 1e6, 18.0),
    tau: clampFinite(params.tau, 0, 20, 3.5),
    rabiDuration: clampFinite(params.rabiDuration, 0.2, 20, 4.0),
    ensembleSize: Math.max(5, Math.min(101, Math.round(finiteOr(params.ensembleSize, 41)))),
  };
}

/**
 * Compute T2* from inhomogeneous broadening σ_Δ: T2* = sqrt(2) / σ_Δ (for Gaussian e^{-(t/T2*)^2}).
 */
export function computeT2Star(sigmaDetuning: number): number {
  const s = clampFinite(sigmaDetuning, 0, 100, 0);
  if (s <= 1e-9) return Infinity;
  return Math.SQRT2 / s;
}

/**
 * Build standard pulse sequence for the selected experiment mode.
 */
export function buildPulseSequence(
  mode: SpinExperimentMode,
  rawParams: SpinQubitParams,
  customSegments?: PulseSegment[]
): PulseSegment[] {
  const p = sanitizeSpinParams(rawParams);
  const piHalfDur = (0.5 * Math.PI) / p.rabiFreq;
  const piDur = Math.PI / p.rabiFreq;

  switch (mode) {
    case 'rabi':
      return [
        {
          id: 'rabi-drive',
          label: 'CW Drive',
          type: 'pulse',
          duration: p.rabiDuration,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
      ];
    case 'ramsey':
      return [
        {
          id: 'ramsey-p1',
          label: 'π/2 (X)',
          type: 'pulse',
          duration: piHalfDur,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
        {
          id: 'ramsey-tau',
          label: 'Free τ',
          type: 'delay',
          duration: p.tau,
          phaseDeg: 0,
          amplitudeScale: 0,
        },
        {
          id: 'ramsey-p2',
          label: 'π/2 (X)',
          type: 'pulse',
          duration: piHalfDur,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
      ];
    case 'hahn':
      return [
        {
          id: 'hahn-p1',
          label: 'π/2 (X)',
          type: 'pulse',
          duration: piHalfDur,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
        {
          id: 'hahn-tau1',
          label: 'Free τ/2',
          type: 'delay',
          duration: 0.5 * p.tau,
          phaseDeg: 0,
          amplitudeScale: 0,
        },
        {
          id: 'hahn-pi',
          label: 'π (Y)',
          type: 'pulse',
          duration: piDur,
          phaseDeg: 90,
          amplitudeScale: 1,
        },
        {
          id: 'hahn-tau2',
          label: 'Free τ/2',
          type: 'delay',
          duration: 0.5 * p.tau,
          phaseDeg: 0,
          amplitudeScale: 0,
        },
        {
          id: 'hahn-p2',
          label: 'π/2 (X)',
          type: 'pulse',
          duration: piHalfDur,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
      ];
    case 'custom':
      if (customSegments && customSegments.length > 0) {
        return customSegments.map((seg, idx) => ({
          id: seg.id || `seg-${idx}`,
          label: seg.label || (seg.type === 'delay' ? 'Delay' : 'Pulse'),
          type: seg.type,
          duration: clampFinite(seg.duration, 0.01, 20, 0.5),
          phaseDeg: clampFinite(seg.phaseDeg, -360, 360, 0),
          amplitudeScale: seg.type === 'delay' ? 0 : clampFinite(seg.amplitudeScale, 0, 5, 1),
        }));
      }
      return [
        {
          id: 'c1',
          label: 'π/2 (X)',
          type: 'pulse',
          duration: piHalfDur,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
        {
          id: 'c2',
          label: 'Delay',
          type: 'delay',
          duration: 1.0,
          phaseDeg: 0,
          amplitudeScale: 0,
        },
        {
          id: 'c3',
          label: 'π (X)',
          type: 'pulse',
          duration: piDur,
          phaseDeg: 0,
          amplitudeScale: 1,
        },
      ];
  }
}

interface BlochState {
  rx: number;
  ry: number;
  rz: number;
}

/**
 * Exact Rodrigues rotation + T2 relaxation over small step dt for Bloch vector under
 * Hamiltonian H = (deltaEff/2) sigma_z + (wx/2) sigma_x + (wy/2) sigma_y.
 * Bloch equations: dr/dt = Omega_vec x r - (rx/T2, ry/T2, 0)
 * where Omega_vec = (wx, wy, deltaEff).
 */
function advanceBlochStep(
  state: BlochState,
  wx: number,
  wy: number,
  wz: number,
  t2: number,
  dt: number
): BlochState {
  if (dt <= 0) return state;

  // Apply half-step T2 transverse damping (Strang splitting for stability)
  const dampHalf = t2 === Infinity || t2 <= 0 ? 1 : Math.exp(-0.5 * (dt / t2));
  let rx = state.rx * dampHalf;
  let ry = state.ry * dampHalf;
  let rz = state.rz;

  // Exact rotation around Omega_vec = (wx, wy, wz)
  const omega = Math.hypot(wx, wy, wz);
  if (omega > 1e-12) {
    const theta = omega * dt;
    const ux = wx / omega;
    const uy = wy / omega;
    const uz = wz / omega;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const oneMinusC = 1 - c;
    const uDotR = ux * rx + uy * ry + uz * rz;

    // Rodrigues formula: r' = r cos(theta) + (u x r) sin(theta) + u (u . r)(1 - cos(theta))
    const crossX = uy * rz - uz * ry;
    const crossY = uz * rx - ux * rz;
    const crossZ = ux * ry - uy * rx;

    rx = rx * c + crossX * s + ux * uDotR * oneMinusC;
    ry = ry * c + crossY * s + uy * uDotR * oneMinusC;
    rz = rz * c + crossZ * s + uz * uDotR * oneMinusC;
  }

  // Second half-step T2 damping
  rx *= dampHalf;
  ry *= dampHalf;

  // Clamp norm <= 1 for numerical safety
  const mag = Math.hypot(rx, ry, rz);
  if (mag > 1) {
    const inv = 1 / mag;
    rx *= inv;
    ry *= inv;
    rz *= inv;
  }

  return { rx, ry, rz };
}

/**
 * Deterministic Gaussian quadrature nodes and normalized weights for delta ~ N(0, sigma^2).
 */
function buildGaussianEnsemble(sigma: number, count: number): Array<{ delta: number; weight: number }> {
  if (sigma <= 1e-9 || count <= 1) {
    return [{ delta: 0, weight: 1 }];
  }
  const n = Math.max(5, Math.min(101, count));
  const zMax = 4.2;
  const dz = (2 * zMax) / (n - 1);
  const nodes: Array<{ delta: number; weight: number }> = [];
  let sumW = 0;

  for (let i = 0; i < n; i++) {
    const z = -zMax + i * dz;
    const w = Math.exp(-0.5 * z * z);
    nodes.push({ delta: z * sigma, weight: w });
    sumW += w;
  }

  for (const node of nodes) {
    node.weight /= sumW;
  }
  return nodes;
}

/**
 * Simulate an entire pulse sequence with quasi-static inhomogeneous broadening ensemble averaging.
 */
export function simulatePulseSequence(
  sequence: PulseSegment[],
  rawParams: SpinQubitParams,
  samplesPerUnitTime = 35
): SpinTimePoint[] {
  const params = sanitizeSpinParams(rawParams);
  const ensemble = buildGaussianEnsemble(params.sigmaDetuning, params.ensembleSize);

  const states: BlochState[] = ensemble.map(() => ({ rx: 0, ry: 0, rz: 1 }));
  const points: SpinTimePoint[] = [
    {
      t: 0,
      p1: 0,
      p0: 1,
      coherence: 0,
      rx: 0,
      ry: 0,
      rz: 1,
      driveX: 0,
      driveY: 0,
    },
  ];

  let currentTime = 0;

  for (const seg of sequence) {
    const duration = clampFinite(seg.duration, 0, 50, 0);
    if (duration <= 1e-9) continue;

    const phaseRad = (finiteOr(seg.phaseDeg, 0) * Math.PI) / 180;
    const amp = seg.type === 'delay' ? 0 : params.rabiFreq * clampFinite(seg.amplitudeScale, 0, 5, 1);
    const wx = amp * Math.cos(phaseRad);
    const wy = amp * Math.sin(phaseRad);

    const nSteps = Math.max(2, Math.min(400, Math.ceil(duration * samplesPerUnitTime)));
    const dt = duration / nSteps;

    for (let s = 0; s < nSteps; s++) {
      currentTime += dt;
      let avgRx = 0;
      let avgRy = 0;
      let avgRz = 0;

      for (let j = 0; j < ensemble.length; j++) {
        const wz = params.detuning + ensemble[j].delta;
        const next = advanceBlochStep(states[j], wx, wy, wz, params.t2, dt);
        states[j] = next;
        const w = ensemble[j].weight;
        avgRx += w * next.rx;
        avgRy += w * next.ry;
        avgRz += w * next.rz;
      }

      const p1 = clampFinite(0.5 * (1 - avgRz), 0, 1, 0);
      const coherence = clampFinite(0.5 * Math.hypot(avgRx, avgRy), 0, 0.5, 0);

      points.push({
        t: currentTime,
        p1,
        p0: 1 - p1,
        coherence,
        rx: avgRx,
        ry: avgRy,
        rz: avgRz,
        driveX: wx,
        driveY: wy,
      });
    }
  }

  return points;
}

/**
 * Evaluate final Bloch state of a pulse sequence at a single delay tau (fast endpoint evaluation).
 */
function evaluateSequenceEndpoint(
  sequence: PulseSegment[],
  params: SpinQubitParams,
  ensemble: Array<{ delta: number; weight: number }>
): { p1: number; coherence: number } {
  let avgRx = 0;
  let avgRy = 0;
  let avgRz = 0;

  for (let j = 0; j < ensemble.length; j++) {
    let state: BlochState = { rx: 0, ry: 0, rz: 1 };
    const wz = params.detuning + ensemble[j].delta;

    for (const seg of sequence) {
      const duration = Math.max(0, seg.duration);
      if (duration <= 1e-12) continue;

      if (seg.type === 'delay') {
        state = advanceBlochStep(state, 0, 0, wz, params.t2, duration);
      } else {
        const phaseRad = (seg.phaseDeg * Math.PI) / 180;
        const amp = params.rabiFreq * seg.amplitudeScale;
        const wx = amp * Math.cos(phaseRad);
        const wy = amp * Math.sin(phaseRad);
        // Subdivide finite-duration pulse for high accuracy
        const substeps = Math.max(4, Math.ceil(duration * Math.max(1, amp) * 4));
        const dt = duration / substeps;
        for (let k = 0; k < substeps; k++) {
          state = advanceBlochStep(state, wx, wy, wz, params.t2, dt);
        }
      }
    }

    const w = ensemble[j].weight;
    avgRx += w * state.rx;
    avgRy += w * state.ry;
    avgRz += w * state.rz;
  }

  return {
    p1: clampFinite(0.5 * (1 - avgRz), 0, 1, 0),
    coherence: clampFinite(0.5 * Math.hypot(avgRx, avgRy), 0, 0.5, 0),
  };
}

/**
 * Sweep free-evolution delay τ to compare Ramsey T2* dephasing vs Hahn Echo T2 refocusing.
 */
export function simulateRamseyVsHahnSweep(
  rawParams: SpinQubitParams,
  maxTau = 12,
  numPoints = 60
): DelaySweepPoint[] {
  const params = sanitizeSpinParams(rawParams);
  const safeMaxTau = clampFinite(maxTau, 0.5, 30, 12);
  const n = Math.max(10, Math.min(160, Math.round(numPoints)));
  const ensemble = buildGaussianEnsemble(params.sigmaDetuning, params.ensembleSize);

  const out: DelaySweepPoint[] = [];
  for (let i = 0; i < n; i++) {
    const tau = (i / (n - 1)) * safeMaxTau;
    const stepParams = { ...params, tau };

    const ramseySeq = buildPulseSequence('ramsey', stepParams);
    const hahnSeq = buildPulseSequence('hahn', stepParams);

    const ramseyEnd = evaluateSequenceEndpoint(ramseySeq, stepParams, ensemble);
    const hahnEnd = evaluateSequenceEndpoint(hahnSeq, stepParams, ensemble);

    out.push({
      tau,
      ramseyP1: ramseyEnd.p1,
      ramseyCoherence: ramseyEnd.coherence,
      hahnP1: hahnEnd.p1,
      hahnCoherence: hahnEnd.coherence,
    });
  }
  return out;
}

/**
 * Compute 2D Chevron map P_|1>(t, Delta) for Rabi oscillations across detuning range.
 */
export function computeRabiChevronMap(
  rawParams: SpinQubitParams,
  detuningSpan = 10,
  nDetuning = 41,
  nTime = 64
): ChevronMapData {
  const params = sanitizeSpinParams(rawParams);
  const span = clampFinite(detuningSpan, 1, 25, 10);
  const rows = Math.max(11, Math.min(81, Math.round(nDetuning)));
  const cols = Math.max(16, Math.min(120, Math.round(nTime)));

  const times: number[] = [];
  const detunings: number[] = [];
  const dt = params.rabiDuration / (cols - 1);

  for (let c = 0; c < cols; c++) {
    times.push(c * dt);
  }
  for (let r = 0; r < rows; r++) {
    detunings.push(-span + (2 * span * r) / (rows - 1));
  }

  const values = new Float64Array(rows * cols);
  // Use reduced ensemble size for interactive Chevron grid speed while preserving T2* broadening
  const ensemble = buildGaussianEnsemble(params.sigmaDetuning, Math.min(15, params.ensembleSize));

  for (let r = 0; r < rows; r++) {
    const baseDelta = detunings[r];
    const states = ensemble.map(() => ({ rx: 0, ry: 0, rz: 1 }));
    values[r * cols] = 0;

    for (let c = 1; c < cols; c++) {
      let avgRz = 0;
      const substeps = Math.max(2, Math.ceil(dt * params.rabiFreq * 3));
      const subDt = dt / substeps;
      for (let j = 0; j < ensemble.length; j++) {
        const wz = baseDelta + ensemble[j].delta;
        let st = states[j];
        for (let k = 0; k < substeps; k++) {
          st = advanceBlochStep(st, params.rabiFreq, 0, wz, params.t2, subDt);
        }
        states[j] = st;
        avgRz += ensemble[j].weight * st.rz;
      }
      values[r * cols + c] = clampFinite(0.5 * (1 - avgRz), 0, 1, 0);
    }
  }

  return { times, detunings, values };
}
