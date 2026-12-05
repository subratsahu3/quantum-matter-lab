import { describe, expect, it } from 'vitest';
import { solveQWZModel, solveSSHModel } from './topology';

describe('Topological Materials (SSH & QWZ)', () => {
  it('finds two E ~ 0 topological edge states and winding number nu=1 for SSH when |v| < |w| (OBC)', () => {
    const res = solveSSHModel({
      v: 0.35,
      w: 1.4,
      numCells: 16,
      boundary: 'open',
    });

    expect(res.windingNumber).toBe(1);
    expect(res.isCritical).toBe(false);

    const zeroModes = res.states.filter((s) => Math.abs(s.energy) < 1e-3);
    expect(zeroModes.length).toBe(2);
    expect(zeroModes.every((s) => s.isEdgeState)).toBe(true);
  });

  it('finds gapped bulk with nu=0 and no edge modes for SSH when |v| > |w|', () => {
    const res = solveSSHModel({
      v: 1.4,
      w: 0.35,
      numCells: 16,
      boundary: 'open',
    });

    expect(res.windingNumber).toBe(0);
    const zeroModes = res.states.filter((s) => Math.abs(s.energy) < 0.2);
    expect(zeroModes.length).toBe(0);
    expect(res.states.some((s) => s.isEdgeState)).toBe(false);
  });

  it('computes exact Fukui-Hatsugai-Suzuki Chern numbers C = +/-1 and 0 for QWZ insulator', () => {
    const topoNeg = solveQWZModel({ mass: -1.0, gridSize: 28 });
    const topoPos = solveQWZModel({ mass: 1.0, gridSize: 28 });
    const trivialHigh = solveQWZModel({ mass: 2.8, gridSize: 28 });
    const trivialLow = solveQWZModel({ mass: -2.8, gridSize: 28 });

    expect(Math.abs(topoNeg.chernNumber)).toBe(1);
    expect(Math.abs(topoPos.chernNumber)).toBe(1);
    // The two topological phases (-2 < m < 0) and (0 < m < 2) must carry opposite Chern signs
    expect(topoNeg.chernNumber).toBe(-topoPos.chernNumber);
    expect(Math.abs(topoNeg.rawChernSum - topoNeg.chernNumber)).toBeLessThan(1e-6);

    expect(trivialHigh.chernNumber).toBe(0);
    expect(trivialLow.chernNumber).toBe(0);
  });

  it('preserves E ~ 0 SSH topological edge states under mild chiral hopping disorder delta_t < |w - v|', () => {
    const v = 0.35;
    const w = 1.4;
    const mildDisorder = 0.4; // < |w - v| = 1.05

    const res = solveSSHModel({
      v,
      w,
      numCells: 18,
      boundary: 'open',
      disorder: mildDisorder,
      disorderSeed: 101,
    });

    const edgeStates = res.states.filter((s) => s.isEdgeState);
    expect(edgeStates.length).toBe(2);
    expect(res.zeroModeSplitting).toBeLessThan(0.05);
    expect(res.bulkGap).toBeGreaterThan(0.5);
    for (const edge of edgeStates) {
      expect(Math.abs(edge.energy)).toBeLessThan(0.05);
    }
  });
});
