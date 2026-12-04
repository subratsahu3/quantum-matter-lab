import { describe, expect, it } from 'vitest';
import {
  buildPulseSequence,
  computeRabiChevronMap,
  computeT2Star,
  DEFAULT_SPIN_PARAMS,
  simulatePulseSequence,
  simulateRamseyVsHahnSweep,
} from './spinQubit';

describe('Spin Qubit ESR/NMR Simulator', () => {
  it('achieves near-unit population inversion P_|1> ~ 1 on a resonant pi-pulse', () => {
    const rabiFreq = 4.0;
    const piDuration = Math.PI / rabiFreq;
    const params = {
      ...DEFAULT_SPIN_PARAMS,
      detuning: 0,
      rabiFreq,
      sigmaDetuning: 0,
      t2: Infinity,
      rabiDuration: piDuration,
    };

    const seq = buildPulseSequence('rabi', params);
    const trace = simulatePulseSequence(seq, params, 60);
    const last = trace[trace.length - 1];
    expect(last.p1).toBeGreaterThan(0.999);
    expect(last.p0).toBeLessThan(0.001);
  });

  it('demonstrates Hahn Spin Echo revival exceeding Ramsey T2* decay under inhomogeneous broadening', () => {
    const params = {
      ...DEFAULT_SPIN_PARAMS,
      detuning: 0.8,
      rabiFreq: 12.0, // short pulses compared to tau
      sigmaDetuning: 1.5, // T2* ~ 0.94
      t2: 30.0,
      ensembleSize: 51,
    };

    const t2Star = computeT2Star(params.sigmaDetuning);
    expect(t2Star).toBeCloseTo(Math.SQRT2 / 1.5, 6);

    const sweep = simulateRamseyVsHahnSweep(params, 6.0, 31);
    // Pick a delay well past T2* (~ 3.6 >> 0.94)
    const latePoint = sweep.find((pt) => pt.tau >= 3.5)!;

    // Ramsey P1 approaches 0.5 (total dephasing, coherence ~ 0), while Hahn Echo revives strongly
    expect(Math.abs(latePoint.ramseyP1 - 0.5)).toBeLessThan(0.05);
    expect(latePoint.hahnP1).toBeGreaterThan(0.8);
    expect(latePoint.hahnP1 - latePoint.ramseyP1).toBeGreaterThan(0.3);
  });

  it('builds valid Chevron Rabi-detuning map bounded in [0, 1]', () => {
    const chevron = computeRabiChevronMap(DEFAULT_SPIN_PARAMS, 8, 21, 32);
    expect(chevron.detunings.length).toBe(21);
    expect(chevron.times.length).toBe(32);
    expect(chevron.values.length).toBe(21 * 32);

    for (let i = 0; i < chevron.values.length; i++) {
      expect(Number.isFinite(chevron.values[i])).toBe(true);
      expect(chevron.values[i]).toBeGreaterThanOrEqual(0);
      expect(chevron.values[i]).toBeLessThanOrEqual(1);
    }
  });
});
