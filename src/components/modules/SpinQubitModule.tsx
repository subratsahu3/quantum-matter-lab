import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  buildPulseSequence,
  computeRabiChevronMap,
  computeT2Star,
  type CpmgPulseCount,
  DEFAULT_SPIN_PARAMS,
  type PulseSegment,
  simulateCPMGDelaySweep,
  simulatePulseSequence,
  simulatePulseSequenceWithOUNoise,
  simulateRamseyVsHahnSweep,
  type SpinExperimentMode,
  type SpinQubitParams,
} from '../../physics/spinQubit';
import { HiDPICanvas } from '../ui/HiDPICanvas';
import { MetricTile, SliderControl, TransportBar } from '../ui/ControlPanel';
import { TheoryCard } from '../ui/TheoryCard';
import { colorMapPlasma, drawLinePlot } from '../../utils/canvasPlot';
import {
  exportCanvasPNG,
  exportCSVTelemetry,
  exportJSONTelemetry,
  exportMarkdownReport,
} from '../../utils/exportUtils';
import { formatMarkdownLabReport, type NotebookRunSnapshot } from '../../utils/notebook';

interface SpinQubitModuleProps {
  onSaveSnapshot?: (snapshot: Omit<NotebookRunSnapshot, 'id' | 'timestamp'>) => void;
}

const CPMG_COUNTS: CpmgPulseCount[] = [1, 2, 4, 8, 16];

const THEORY_EQUATIONS = [
  {
    label: 'Rotating-Frame Spin Hamiltonian',
    formula: 'H(t) = ½[Δ + δ(t)] σ_z + ½[Ω_X(t) σ_x + Ω_Y(t) σ_y]',
    description: 'Drives Rabi nutation, Ramsey interference fringes, Hahn Echo, and CPMG refocusing pulses.',
  },
  {
    label: 'Inhomogeneous Broadening T₂*',
    formula: 'T₂* = √2 / σ_Δ,   ⟨cos(δ·τ)⟩ = exp(-(τ / T₂*)²)',
    description: 'Quasi-static Gaussian detuning spread causes rapid free-induction dephasing in Ramsey sequences.',
  },
  {
    label: 'Ornstein-Uhlenbeck Correlated Noise',
    formula: 'dδ(t) = -(δ/τ_c)dt + σ_Δ√(2/τ_c) dW_t,   S(ω) ∝ σ_Δ² τ_c / (1 + ω²τ_c²)',
    description: 'Finite noise correlation time τ_c limits single-pulse Hahn echo; high-frequency noise still leaks through.',
  },
  {
    label: 'CPMG Filter Function & T₂ Scaling',
    formula: 't_k = (k - ½)τ/N (π_Y pulses),   T₂^{CPMG}(N) ∝ N^{2/3} (for τ ≪ τ_c)',
    description: 'N equidistant π_Y pulses shift the filter passband to ω ~ πN/τ, dynamically decoupling low-frequency noise.',
  },
];

export const SpinQubitModule: React.FC<SpinQubitModuleProps> = ({ onSaveSnapshot }) => {
  const [mode, setMode] = useState<SpinExperimentMode>('hahn');
  const [params, setParams] = useState<SpinQubitParams>(DEFAULT_SPIN_PARAMS);
  const [customSegments, setCustomSegments] = useState<PulseSegment[]>(() =>
    buildPulseSequence('custom', DEFAULT_SPIN_PARAMS)
  );
  const [cursorIdx, setCursorIdx] = useState<number>(Infinity);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeSequence = useMemo(
    () => buildPulseSequence(mode, params, customSegments),
    [mode, params, customSegments]
  );

  const trace = useMemo(
    () =>
      mode === 'cpmg'
        ? simulatePulseSequenceWithOUNoise(activeSequence, params, 36, 48)
        : simulatePulseSequence(activeSequence, params, 36),
    [mode, activeSequence, params]
  );

  const delaySweep = useMemo(
    () => simulateRamseyVsHahnSweep(params, 10.0, 56),
    [params]
  );

  const cpmgSweep = useMemo(
    () => simulateCPMGDelaySweep(params, 14.0, 36, 64),
    [params]
  );

  const chevronMap = useMemo(
    () => computeRabiChevronMap(params, 10.0, 39, 64),
    [params]
  );

  const effectiveIdx = Math.min(trace.length - 1, Math.max(0, cursorIdx));
  const currentPoint = trace[effectiveIdx] ?? trace[trace.length - 1];
  const t2Star = computeT2Star(params.sigmaDetuning);
  const activeCpmgKey = String(params.cpmgPulses ?? 8) as '1' | '2' | '4' | '8' | '16';
  const activeCpmgT2 = cpmgSweep.t2Estimates[activeCpmgKey];

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setCursorIdx((prev) => {
        const start = prev >= trace.length - 1 ? 0 : prev;
        const next = start + 2;
        if (next >= trace.length - 1) {
          setIsPlaying(false);
          return trace.length - 1;
        }
        return next;
      });
    }, 30);
    return () => window.clearInterval(id);
  }, [isPlaying, trace.length]);

  const drawTraceChart = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const visible = trace.slice(0, effectiveIdx + 1);
      const maxT = trace.length > 0 ? trace[trace.length - 1].t : 1;
      const modeTitle =
        mode === 'cpmg' ? `CPMG-${params.cpmgPulses ?? 8} (OU τ_c=${(params.tauC ?? 3.5).toFixed(1)})` : mode.toUpperCase();
      drawLinePlot(
        ctx,
        width,
        height,
        [
          {
            label: 'P_|1>(t)',
            color: '#38bdf8',
            data: visible.map((p) => ({ x: p.t, y: p.p1 })),
            lineWidth: 2.3,
          },
          {
            label: '|ρ₀₁|(t)',
            color: '#34d399',
            data: visible.map((p) => ({ x: p.t, y: p.coherence * 2 })),
            dashed: true,
            lineWidth: 1.7,
          },
        ],
        {
          title: `Live Pulse Evolution — ${modeTitle}`,
          xLabel: 'Time t',
          yLabel: 'P_|1> / Coherence',
          xMin: 0,
          xMax: Math.max(0.5, maxT),
          yMin: 0,
          yMax: 1.04,
        }
      );
    },
    [trace, effectiveIdx, mode, params.cpmgPulses, params.tauC]
  );

  const drawPulseTimingDiagram = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const maxT = trace.length > 0 ? trace[trace.length - 1].t : 1;
      const m = { top: 24, right: 18, bottom: 26, left: 50 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Pulse Timing Diagram (Ω_X / Ω_Y Envelope)', m.left, 5);

      const midY = m.top + plotH * 0.55;
      const scaleY = plotH * 0.36;

      let accT = 0;
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      for (const seg of activeSequence) {
        const x0 = m.left + (accT / maxT) * plotW;
        const x1 = m.left + ((accT + seg.duration) / maxT) * plotW;
        if (seg.type === 'pulse') {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.1)';
          ctx.fillRect(x0, m.top, Math.max(1, x1 - x0), plotH);
        }
        if (x1 - x0 > 28) {
          ctx.fillStyle = '#cbd5e1';
          ctx.textAlign = 'center';
          ctx.fillText(seg.label, 0.5 * (x0 + x1), m.top + 4);
        }
        accT += seg.duration;
      }

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.beginPath();
      ctx.moveTo(m.left, midY);
      ctx.lineTo(m.left + plotW, midY);
      ctx.stroke();

      const maxAmp = Math.max(
        1,
        ...trace.map((p) => Math.max(Math.abs(p.driveX), Math.abs(p.driveY)))
      );

      const plotEnvelope = (accessor: (p: typeof trace[0]) => number, color: string): void => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        trace.forEach((p, i) => {
          const px = m.left + (p.t / maxT) * plotW;
          const py = midY - (accessor(p) / maxAmp) * scaleY;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      };

      plotEnvelope((p) => p.driveX, '#fbbf24');
      plotEnvelope((p) => p.driveY, '#a78bfa');

      const curX = m.left + (currentPoint.t / maxT) * plotW;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(curX, m.top);
      ctx.lineTo(curX, m.top + plotH);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);
    },
    [activeSequence, trace, currentPoint.t]
  );

  const drawRamseyVsHahnOrCPMG = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      if (mode === 'cpmg') {
        drawLinePlot(
          ctx,
          width,
          height,
          [
            {
              label: 'N=16',
              color: '#34d399',
              data: cpmgSweep.points.map((d) => ({ x: d.tau, y: d.n16Coherence })),
              lineWidth: 2.3,
            },
            {
              label: 'N=8',
              color: '#38bdf8',
              data: cpmgSweep.points.map((d) => ({ x: d.tau, y: d.n8Coherence })),
              lineWidth: 2.1,
            },
            {
              label: 'N=4',
              color: '#a78bfa',
              data: cpmgSweep.points.map((d) => ({ x: d.tau, y: d.n4Coherence })),
              lineWidth: 1.9,
            },
            {
              label: 'N=2',
              color: '#fbbf24',
              data: cpmgSweep.points.map((d) => ({ x: d.tau, y: d.n2Coherence })),
              lineWidth: 1.8,
            },
            {
              label: 'N=1 (Hahn)',
              color: '#fb923c',
              data: cpmgSweep.points.map((d) => ({ x: d.tau, y: d.n1Coherence })),
              dashed: true,
              lineWidth: 1.8,
            },
            {
              label: 'Ramsey',
              color: '#fb7185',
              data: cpmgSweep.points.map((d) => ({ x: d.tau, y: d.ramseyCoherence })),
              dashed: true,
              lineWidth: 1.5,
            },
          ],
          {
            title: `CPMG Coherence Extension under OU Noise (τ_c = ${(params.tauC ?? 3.5).toFixed(1)})`,
            xLabel: 'Total Free Evolution τ',
            yLabel: 'Coherence C(τ)',
            yMin: 0,
            yMax: 1.04,
          }
        );
      } else {
        drawLinePlot(
          ctx,
          width,
          height,
          [
            {
              label: 'Hahn Echo P_|1>(τ)',
              color: '#34d399',
              data: delaySweep.map((d) => ({ x: d.tau, y: d.hahnP1 })),
              lineWidth: 2.3,
            },
            {
              label: 'Ramsey P_|1>(τ)',
              color: '#fb7185',
              data: delaySweep.map((d) => ({ x: d.tau, y: d.ramseyP1 })),
              lineWidth: 2.0,
            },
          ],
          {
            title: 'Ramsey T₂* Decay vs Hahn Echo Revival',
            xLabel: 'Free Evolution Delay τ',
            yLabel: 'Final P_|1>',
            yMin: 0,
            yMax: 1.04,
          }
        );
      }
    },
    [mode, cpmgSweep, delaySweep, params.tauC]
  );

  const drawChevronMap = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const m = { top: 24, right: 52, bottom: 32, left: 50 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const rows = chevronMap.detunings.length;
      const cols = chevronMap.times.length;
      const cellW = plotW / cols;
      const cellH = plotH / rows;

      for (let r = 0; r < rows; r++) {
        const py = m.top + (rows - 1 - r) * cellH;
        for (let c = 0; c < cols; c++) {
          const val = chevronMap.values[r * cols + c];
          const [red, green, blue] = colorMapPlasma(val);
          ctx.fillStyle = `rgb(${red},${green},${blue})`;
          ctx.fillRect(m.left + c * cellW, py, Math.ceil(cellW), Math.ceil(cellH));
        }
      }

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('2D Rabi Chevron Map P_|1>(t, Δ)', m.left, 5);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(chevronMap.detunings[rows - 1].toFixed(0), m.left - 5, m.top + 6);
      ctx.fillText('0', m.left - 5, m.top + plotH / 2);
      ctx.fillText(chevronMap.detunings[0].toFixed(0), m.left - 5, m.top + plotH - 6);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('0', m.left, m.top + plotH + 4);
      ctx.fillText(params.rabiDuration.toFixed(1), m.left + plotW, m.top + plotH + 4);
      ctx.fillText('Drive Time t', m.left + plotW / 2, m.top + plotH + 15);

      const cbX = m.left + plotW + 10;
      const cbW = 12;
      for (let y = 0; y < plotH; y++) {
        const val = 1 - y / plotH;
        const [r, g, b] = colorMapPlasma(val);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(cbX, m.top + y, cbW, 2);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.strokeRect(cbX, m.top, cbW, plotH);
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('1.0', cbX + cbW + 4, m.top + 5);
      ctx.fillText('0.0', cbX + cbW + 4, m.top + plotH - 5);
    },
    [chevronMap, params.rabiDuration]
  );

  const addCustomSegment = (type: 'pulse' | 'delay', angleDeg?: number): void => {
    const id = `seg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (type === 'delay') {
      setCustomSegments((prev) => [
        ...prev,
        { id, label: 'Delay', type: 'delay', duration: 1.0, phaseDeg: 0, amplitudeScale: 0 },
      ]);
    } else {
      const targetAngle = angleDeg ?? 90;
      const dur = ((targetAngle * Math.PI) / 180) / params.rabiFreq;
      setCustomSegments((prev) => [
        ...prev,
        {
          id,
          label: `${targetAngle}° (X)`,
          type: 'pulse',
          duration: Number(dur.toFixed(3)),
          phaseDeg: 0,
          amplitudeScale: 1,
        },
      ]);
    }
    setCursorIdx(Infinity);
  };

  const buildSnapshot = (): Omit<NotebookRunSnapshot, 'id' | 'timestamp'> => ({
    moduleId: 'spin',
    moduleName: 'Spin Qubits',
    title: mode === 'cpmg' ? `CPMG-${params.cpmgPulses ?? 8} (τ_c=${(params.tauC ?? 3.5).toFixed(1)})` : `Spin ${mode.toUpperCase()}`,
    parameters: {
      mode,
      detuning: params.detuning,
      rabiFreq: params.rabiFreq,
      sigmaDetuning: params.sigmaDetuning,
      t2: params.t2,
      tau: params.tau,
      ...(mode === 'cpmg' ? { cpmgPulses: params.cpmgPulses ?? 8, tauC: params.tauC ?? 3.5 } : {}),
    },
    kpis: {
      finalP1: currentPoint.p1,
      coherence2Rho01: 2 * currentPoint.coherence,
      t2Star: t2Star === Infinity ? 'Inf' : t2Star,
      ...(mode === 'cpmg'
        ? {
            t2Cpmg: activeCpmgT2 === Infinity ? 'Inf' : activeCpmgT2,
            t2HahnN1: cpmgSweep.t2Estimates['1'] === Infinity ? 'Inf' : cpmgSweep.t2Estimates['1'],
          }
        : {}),
    },
  });

  return (
    <div className="module-layout">
      <aside className="panel-card">
        <div className="panel-heading">
          <h2>Spin Qubit Controls</h2>
          <span className="panel-tag">{mode === 'cpmg' ? `CPMG-${params.cpmgPulses ?? 8}` : 'ESR / NMR'}</span>
        </div>

        <div className="controls-stack">
          <div className="field-group">
            <span className="field-label">Experiment Protocol</span>
            <div className="segmented-group">
              {(['rabi', 'ramsey', 'hahn', 'cpmg', 'custom'] as SpinExperimentMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`segmented-btn ${mode === m ? 'active' : ''}`}
                  onClick={() => {
                    setMode(m);
                    setIsPlaying(false);
                    setCursorIdx(Infinity);
                  }}
                >
                  {m === 'hahn'
                    ? 'Hahn'
                    : m === 'cpmg'
                    ? 'CPMG'
                    : m.charAt(0).toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </div>

          {mode === 'cpmg' && (
            <div className="field-group">
              <span className="field-label">CPMG π-Pulses N</span>
              <div className="segmented-group">
                {CPMG_COUNTS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`segmented-btn ${(params.cpmgPulses ?? 8) === n ? 'active' : ''}`}
                    onClick={() => {
                      setParams((p) => ({ ...p, cpmgPulses: n }));
                      setCursorIdx(Infinity);
                    }}
                  >
                    N={n}
                  </button>
                ))}
              </div>
            </div>
          )}

          <SliderControl
            label="Larmor Detuning Δ"
            value={params.detuning}
            min={-8}
            max={8}
            step={0.1}
            onChange={(v) => setParams((p) => ({ ...p, detuning: v }))}
          />
          <SliderControl
            label="Rabi Frequency Ω_R"
            value={params.rabiFreq}
            min={0.5}
            max={16}
            step={0.1}
            onChange={(v) => setParams((p) => ({ ...p, rabiFreq: v }))}
          />
          <SliderControl
            label="Phase Noise Amplitude σ_Δ"
            value={params.sigmaDetuning}
            min={0}
            max={3.5}
            step={0.05}
            onChange={(v) => setParams((p) => ({ ...p, sigmaDetuning: v }))}
          />
          {mode === 'cpmg' && (
            <SliderControl
              label="OU Noise Correlation τ_c"
              value={Math.min(20, params.tauC ?? 3.5)}
              min={0.3}
              max={20}
              step={0.2}
              onChange={(v) => setParams((p) => ({ ...p, tauC: v }))}
            />
          )}
          <SliderControl
            label="Intrinsic T₂"
            value={Math.min(60, params.t2)}
            min={1}
            max={60}
            step={0.5}
            onChange={(v) => setParams((p) => ({ ...p, t2: v }))}
          />
          {(mode === 'ramsey' || mode === 'hahn' || mode === 'cpmg') && (
            <SliderControl
              label="Free Evolution Delay τ"
              value={params.tau}
              min={0.2}
              max={14}
              step={0.1}
              onChange={(v) => setParams((p) => ({ ...p, tau: v }))}
            />
          )}
          {mode === 'rabi' && (
            <SliderControl
              label="Rabi Window T"
              value={params.rabiDuration}
              min={0.5}
              max={10}
              step={0.1}
              onChange={(v) => setParams((p) => ({ ...p, rabiDuration: v }))}
            />
          )}

          {mode === 'custom' && (
            <div className="field-group">
              <div className="panel-heading" style={{ marginBottom: '0.35rem' }}>
                <span className="field-label">Custom Sequence Builder</span>
                <div className="transport-group">
                  <button
                    type="button"
                    className="preset-chip"
                    onClick={() => addCustomSegment('pulse', 90)}
                  >
                    <Plus size={11} /> π/2
                  </button>
                  <button
                    type="button"
                    className="preset-chip"
                    onClick={() => addCustomSegment('pulse', 180)}
                  >
                    <Plus size={11} /> π
                  </button>
                  <button
                    type="button"
                    className="preset-chip"
                    onClick={() => addCustomSegment('delay')}
                  >
                    <Plus size={11} /> Delay
                  </button>
                </div>
              </div>
              <div className="pulse-builder-list">
                {customSegments.map((seg, idx) => (
                  <div key={seg.id} className="pulse-item">
                    <span>
                      {idx + 1}. {seg.type === 'delay' ? 'Delay' : 'Pulse'}
                    </span>
                    <input
                      type="number"
                      step={0.05}
                      min={0.05}
                      max={15}
                      value={seg.duration}
                      title="Duration"
                      onChange={(e) => {
                        const val = Number.parseFloat(e.target.value);
                        if (!Number.isFinite(val)) return;
                        setCustomSegments((prev) =>
                          prev.map((s) => (s.id === seg.id ? { ...s, duration: val } : s))
                        );
                      }}
                    />
                    {seg.type === 'pulse' ? (
                      <input
                        type="number"
                        step={45}
                        min={0}
                        max={360}
                        value={seg.phaseDeg}
                        title="Phase (deg)"
                        onChange={(e) => {
                          const val = Number.parseFloat(e.target.value);
                          if (!Number.isFinite(val)) return;
                          setCustomSegments((prev) =>
                            prev.map((s) => (s.id === seg.id ? { ...s, phaseDeg: val } : s))
                          );
                        }}
                      />
                    ) : (
                      <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>free</span>
                    )}
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '0.2rem 0.35rem', borderRadius: '5px' }}
                      onClick={() =>
                        setCustomSegments((prev) => prev.filter((s) => s.id !== seg.id))
                      }
                      disabled={customSegments.length <= 1}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="formula-box">
            T₂* = √2 / σ_Δ = {t2Star === Infinity ? '∞' : t2Star.toFixed(2)}
            <br />
            {mode === 'cpmg'
              ? `OU noise (τ_c=${(params.tauC ?? 3.5).toFixed(1)}): CPMG-${params.cpmgPulses ?? 8} extends T₂^eff to ${activeCpmgT2 === Infinity ? '∞' : activeCpmgT2.toFixed(2)}.`
              : `Quasi-static noise δ ~ N(0, σ_Δ²) averaged over ${params.ensembleSize} isochromats.`}
          </div>
        </div>
      </aside>

      <div className="workspace-col">
        <TransportBar
          isRunning={isPlaying}
          onToggleRun={() => {
            if (!isPlaying && effectiveIdx >= trace.length - 1) {
              setCursorIdx(0);
            }
            setIsPlaying((p) => !p);
          }}
          onStep={() => {
            setIsPlaying(false);
            setCursorIdx((prev) =>
              prev >= trace.length - 1 ? 1 : Math.min(trace.length - 1, prev + 4)
            );
          }}
          onReset={() => {
            setIsPlaying(false);
            setParams(DEFAULT_SPIN_PARAMS);
            setCursorIdx(Infinity);
          }}
          onSnapshot={onSaveSnapshot ? () => onSaveSnapshot(buildSnapshot()) : undefined}
          onExportCSV={() =>
            exportCSVTelemetry(
              `spin-qubit-${mode}.csv`,
              ['t', 'P1', 'P0', 'coherence', 'rx', 'ry', 'rz', 'driveX', 'driveY'],
              trace.map((p) => [
                p.t.toFixed(5),
                p.p1.toFixed(6),
                p.p0.toFixed(6),
                p.coherence.toFixed(6),
                p.rx.toFixed(6),
                p.ry.toFixed(6),
                p.rz.toFixed(6),
                p.driveX.toFixed(4),
                p.driveY.toFixed(4),
              ])
            )
          }
          onExportJSON={() =>
            exportJSONTelemetry(`spin-qubit-${mode}.json`, {
              module: 'Spin Qubits',
              mode,
              params,
              activeSequence,
              trace,
              delaySweep,
              cpmgSweep,
            })
          }
          onExportMarkdown={() => {
            const snap = buildSnapshot();
            exportMarkdownReport(
              `spin-qubit-${mode}-report.md`,
              formatMarkdownLabReport([
                { ...snap, id: 'current', timestamp: new Date().toISOString() },
              ])
            );
          }}
          onExportPNG={() => exportCanvasPNG(primaryCanvasRef.current, `spin-qubit-${mode}.png`)}
        />

        <div className="metrics-grid">
          <MetricTile label="Cursor Time t" value={currentPoint.t.toFixed(2)} accent="cyan" />
          <MetricTile label="Excited P_|1>" value={currentPoint.p1.toFixed(4)} accent="rose" />
          <MetricTile label="Coherence 2|ρ₀₁|" value={(2 * currentPoint.coherence).toFixed(4)} accent="emerald" />
          <MetricTile label="Inhomog. T₂*" value={t2Star === Infinity ? '∞' : t2Star.toFixed(2)} accent="amber" />
          <MetricTile
            label={mode === 'cpmg' ? `T₂^CPMG (N=${params.cpmgPulses ?? 8})` : 'Echo T₂'}
            value={
              mode === 'cpmg'
                ? activeCpmgT2 === Infinity
                  ? '∞'
                  : activeCpmgT2.toFixed(2)
                : params.t2.toFixed(1)
            }
            accent="violet"
          />
          <MetricTile
            label={mode === 'cpmg' ? 'T₂^N1 (Hahn)' : 'π-Pulse Time'}
            value={
              mode === 'cpmg'
                ? cpmgSweep.t2Estimates['1'] === Infinity
                  ? '∞'
                  : cpmgSweep.t2Estimates['1'].toFixed(2)
                : (Math.PI / params.rabiFreq).toFixed(3)
            }
            accent="cyan"
          />
        </div>

        <div className="panel-card">
          <HiDPICanvas
            canvasRef={primaryCanvasRef}
            height={230}
            draw={drawTraceChart}
            deps={[trace, effectiveIdx, mode, params.cpmgPulses, params.tauC]}
            ariaLabel="Spin qubit excited state probability evolution"
          />
          <div style={{ marginTop: '0.65rem' }}>
            <HiDPICanvas
              height={125}
              draw={drawPulseTimingDiagram}
              deps={[activeSequence, trace, currentPoint.t]}
              ariaLabel="Pulse sequence timing diagram"
            />
          </div>
          <div className="legend-row">
            <span className="legend-item"><span className="legend-dot" style={{ background: '#38bdf8' }} /> P_|1⟩(t)</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> Ensemble Coherence</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> Ω_X Drive</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: '#a78bfa' }} /> Ω_Y Drive</span>
          </div>
        </div>

        <div className="charts-grid-2">
          <div className="panel-card">
            <HiDPICanvas
              height={255}
              draw={drawRamseyVsHahnOrCPMG}
              deps={[mode, delaySweep, cpmgSweep]}
              ariaLabel={mode === 'cpmg' ? 'CPMG N-pulse coherence scaling under OU noise' : 'Ramsey decay versus Hahn Spin Echo revival'}
            />
            {mode === 'cpmg' ? (
              <div className="legend-row">
                <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> N=16</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#38bdf8' }} /> N=8</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#a78bfa' }} /> N=4</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> N=2</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#fb923c' }} /> N=1</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#fb7185' }} /> Ramsey</span>
              </div>
            ) : (
              <div className="legend-row">
                <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> Hahn Echo</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#fb7185' }} /> Ramsey (T₂* decay)</span>
              </div>
            )}
          </div>

          <div className="panel-card">
            <HiDPICanvas
              height={255}
              draw={drawChevronMap}
              deps={[chevronMap, params.rabiDuration]}
              ariaLabel="2D Rabi Chevron detuning map"
            />
          </div>
        </div>

        <TheoryCard
          subtitle="Pulsed ESR & CPMG"
          equations={THEORY_EQUATIONS}
          notes={[
            'Switch to CPMG mode to see N ∈ {1, 2, 4, 8, 16} π_Y pulses suppress Ornstein-Uhlenbeck phase noise δ(t) with correlation time τ_c, extending coherence time T₂^CPMG monotonically with N.',
            'Raising Ω_R shortens π-pulses relative to τ so finite-pulse T₂ losses remain minimal.',
          ]}
        />
      </div>
    </div>
  );
};
