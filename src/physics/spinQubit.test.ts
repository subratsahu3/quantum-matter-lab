import { describe, expect, it } from 'vitest';
import {
  buildPulseSequence,
  computeRabiChevronMap,
  computeT2Star,
  DEFAULT_SPIN_PARAMS,
  simulateCPMGDelaySweep,
  simulatePulseSequence,
  simulatePulseSequenceWithOUNoise,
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

  it('shows CPMG N=8 coherence exceeding N=1 Hahn echo under correlated Ornstein-Uhlenbeck noise', () => {
    const params = {
      ...DEFAULT_SPIN_PARAMS,
      detuning: 0.5,
      rabiFreq: 10.0,
      sigmaDetuning: 1.2,
      tauC: 4.0,
      t2: 40.0,
      cpmgPulses: 8,
    };

    const cpmgSeq = buildPulseSequence('cpmg', params);
    const piPulses = cpmgSeq.filter((s) => s.type === 'pulse' && s.label.includes('π (Y)'));
    expect(piPulses.length).toBe(8);

    const liveTrace = simulatePulseSequenceWithOUNoise(cpmgSeq, params, 30, 32);
    expect(liveTrace.length).toBeGreaterThan(10);
    expect(Number.isFinite(liveTrace[liveTrace.length - 1].coherence)).toBe(true);

    const sweep = simulateCPMGDelaySweep(params, 10.0, 26, 64);
    const midPt = sweep.points.find((p) => p.tau >= 5.0)!;
    expect(midPt.n8Coherence).toBeGreaterThan(midPt.n1Coherence + 0.08);
    expect(midPt.n16Coherence).toBeGreaterThanOrEqual(midPt.n8Coherence - 0.01);
    expect(sweep.t2Estimates['8']).toBeGreaterThan(sweep.t2Estimates['1']);
  });
});
