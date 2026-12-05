import { describe, expect, it } from 'vitest';
import {
  computeGPEDiagnostics,
  computeThomasFermiProfile,
  createInitialGPEState,
  DEFAULT_GPE_PARAMS,
  fftInPlace,
  stepGPE,
} from './grossPitaevskii';

describe('1D Gross-Pitaevskii Split-Step Fourier Solver', () => {
  it('satisfies FFT -> IFFT roundtrip accuracy to machine precision', () => {
    const n = 256;
    const origRe = new Float64Array(n);
    const origIm = new Float64Array(n);
    const workRe = new Float64Array(n);
    const workIm = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const x = (i / n) * 2 * Math.PI;
      origRe[i] = Math.cos(3 * x) + 0.4 * Math.sin(11 * x);
      origIm[i] = Math.sin(5 * x) - 0.25 * Math.cos(7 * x);
      workRe[i] = origRe[i];
      workIm[i] = origIm[i];
    }

    fftInPlace(workRe, workIm, false);
    fftInPlace(workRe, workIm, true);

    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      const err = Math.hypot(workRe[i] - origRe[i], workIm[i] - origIm[i]);
      if (err > maxErr) maxErr = err;
    }
    expect(maxErr).toBeLessThan(1e-12);
  });

  it('conserves wavefunction norm sum(|psi|^2 dx) in real-time split-step evolution', () => {
    const params = {
      ...DEFAULT_GPE_PARAMS,
      mode: 'realTime' as const,
      scenario: 'quench' as const,
      dt: 0.01,
    };
    let state = createInitialGPEState(params);
    const initDiag = computeGPEDiagnostics(state, params);
    expect(initDiag.norm).toBeCloseTo(1, 10);

    for (let i = 0; i < 200; i++) {
      state = stepGPE(state, params);
    }

    const finalDiag = computeGPEDiagnostics(state, params);
    expect(finalDiag.norm).toBeCloseTo(1, 10);
    expect(Math.abs(finalDiag.totalEnergy - initDiag.totalEnergy)).toBeLessThan(5e-3);
  });

  it('converges in imaginary time to ground state matching Thomas-Fermi chemical potential', () => {
    const params = {
      ...DEFAULT_GPE_PARAMS,
      mode: 'imaginaryTime' as const,
      trapType: 'harmonic' as const,
      interactionG: 20.0,
      omega: 1.0,
      dt: 0.015,
    };
    let state = createInitialGPEState(params);
    for (let i = 0; i < 300; i++) {
      state = stepGPE(state, params);
    }

    const diag = computeGPEDiagnostics(state, params);
    const tf = computeThomasFermiProfile(state.potential, state.dx, params.interactionG);
    expect(tf).not.toBeNull();
    expect(diag.norm).toBeCloseTo(1, 10);
    // In Thomas-Fermi regime (large g), GPE chemical potential closely tracks mu_TF
    expect(Math.abs(diag.chemicalPotential - tf!.muTF)).toBeLessThan(0.35);
    // Bogoliubov sound speed & healing length are finite and positive for repulsive g > 0
    expect(diag.soundSpeed).toBeGreaterThan(0);
    expect(Number.isFinite(diag.healingLength)).toBe(true);
    expect(diag.healingLength).toBeGreaterThan(0);
  });

  it('initializes double-slit matter-wave interference and preserves norm during diffraction', () => {
    const params = {
      ...DEFAULT_GPE_PARAMS,
      mode: 'realTime' as const,
      scenario: 'doubleSlit' as const,
      interactionG: 4.0,
      dt: 0.01,
    };
    let state = createInitialGPEState(params);
    const initDiag = computeGPEDiagnostics(state, params);
    expect(initDiag.norm).toBeCloseTo(1, 10);

    for (let i = 0; i < 80; i++) {
      state = stepGPE(state, params);
    }
    const afterDiag = computeGPEDiagnostics(state, params);
    expect(afterDiag.norm).toBeCloseTo(1, 10);
    expect(Number.isFinite(afterDiag.soundSpeed)).toBe(true);
  });
});
