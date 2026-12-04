import { describe, expect, it } from 'vitest';
import {
  computeLindbladDiagnostics,
  createInitialDensityMatrix,
  DEFAULT_LINDBLAD_PARAMS,
  simulateLindbladTrajectory,
  stepLindbladRK4,
} from './lindblad';

describe('Lindblad Open Quantum Systems RK4 Solver', () => {
  it('preserves Tr(rho) = 1 and positivity across long dissipative trajectories', () => {
    const initial = createInitialDensityMatrix('plusX');
    const { history } = simulateLindbladTrajectory(initial, DEFAULT_LINDBLAD_PARAMS, 600);

    for (const point of history) {
      expect(point.trace).toBeCloseTo(1, 10);
      expect(point.rho00).toBeGreaterThanOrEqual(0);
      expect(point.rho11).toBeGreaterThanOrEqual(0);
      expect(point.purity).toBeGreaterThanOrEqual(0.5 - 1e-10);
      expect(point.purity).toBeLessThanOrEqual(1 + 1e-10);
      expect(Number.isFinite(point.entropy)).toBe(true);
    }
  });

  it('exhibits purity decay under T1 and T_phi decoherence and converges toward steady state', () => {
    const initial = createInitialDensityMatrix('plusY');
    const initDiag = computeLindbladDiagnostics(initial, 0);
    expect(initDiag.purity).toBeCloseTo(1, 10);

    const { history } = simulateLindbladTrajectory(
      initial,
      {
        detuning: 0,
        rabiFreq: 0,
        t1: 4.0,
        tPhi: 3.0,
        nThermal: 0,
        dt: 0.02,
      },
      500
    );

    const mid = history[100];
    const end = history[history.length - 1];
    expect(mid.purity).toBeLessThan(initDiag.purity);
    expect(mid.coherence).toBeLessThan(initDiag.coherence);
    // At T=0 (nThermal=0) with zero drive, population relaxes to |0> (rho00 -> 1)
    expect(end.rho00).toBeGreaterThan(0.9);
    expect(end.coherence).toBeLessThan(0.05);
  });

  it('produces exact unitary Rabi oscillations when T1 = T_phi = Infinity', () => {
    const initial = createInitialDensityMatrix('ground');
    const omega = Math.PI; // pi-pulse at t = 1.0
    const { finalState } = simulateLindbladTrajectory(
      initial,
      {
        detuning: 0,
        rabiFreq: omega,
        t1: Infinity,
        tPhi: Infinity,
        nThermal: 0,
        dt: 0.01,
      },
      100
    );

    const diag = computeLindbladDiagnostics(finalState, 1.0);
    expect(diag.rho11).toBeCloseTo(1, 5);
    expect(diag.purity).toBeCloseTo(1, 6);
  });

  it('guards safely against NaN and Infinity in solver parameters', () => {
    const initial = createInitialDensityMatrix('ground');
    const next = stepLindbladRK4(initial, {
      detuning: Number.NaN,
      rabiFreq: Number.POSITIVE_INFINITY,
      t1: -5,
      tPhi: Number.NaN,
      nThermal: Number.NEGATIVE_INFINITY,
      dt: Number.NaN,
    });
    const diag = computeLindbladDiagnostics(next, 0);
    expect(diag.trace).toBeCloseTo(1, 10);
    expect(Number.isFinite(diag.purity)).toBe(true);
    expect(Number.isFinite(diag.blochX)).toBe(true);
  });
});
