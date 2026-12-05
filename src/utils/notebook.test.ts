import { describe, expect, it } from 'vitest';
import { formatMarkdownLabReport, type NotebookRunSnapshot } from './notebook';

describe('Lab Notebook Markdown Report Formatting', () => {
  it('generates formatted Markdown report with side-by-side comparison table', () => {
    const runs: NotebookRunSnapshot[] = [
      {
        id: 'r1',
        timestamp: '2026-12-05T16:00:00.000Z',
        moduleId: 'spin',
        moduleName: 'Spin Qubits',
        title: 'CPMG N=1',
        parameters: { cpmgPulses: 1, tauC: 3.5 },
        kpis: { t2Cpmg: 4.12, coherence: 0.31 },
      },
      {
        id: 'r2',
        timestamp: '2026-12-05T16:05:00.000Z',
        moduleId: 'spin',
        moduleName: 'Spin Qubits',
        title: 'CPMG N=8',
        parameters: { cpmgPulses: 8, tauC: 3.5 },
        kpis: { t2Cpmg: 9.84, coherence: 0.78 },
      },
    ];

    const md = formatMarkdownLabReport(runs, runs);
    expect(md).toContain('# Quantum & Condensed Matter Lab — Simulation Report');
    expect(md).toContain('## Side-by-Side Run Comparison');
    expect(md).toContain('CPMG N=1');
    expect(md).toContain('CPMG N=8');
    expect(md).toContain('t2Cpmg');
  });
});
