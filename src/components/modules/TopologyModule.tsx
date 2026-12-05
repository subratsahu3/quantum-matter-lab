import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type BoundaryCondition,
  DEFAULT_QWZ_PARAMS,
  DEFAULT_SSH_PARAMS,
  type QWZParams,
  solveQWZModel,
  solveSSHModel,
  type SSHParams,
} from '../../physics/topology';
import { HiDPICanvas } from '../ui/HiDPICanvas';
import { MetricTile, SliderControl, TransportBar } from '../ui/ControlPanel';
import { TheoryCard } from '../ui/TheoryCard';
import { colorMapDiverging, drawLinePlot } from '../../utils/canvasPlot';
import {
  exportCanvasPNG,
  exportCSVTelemetry,
  exportJSONTelemetry,
  exportMarkdownReport,
} from '../../utils/exportUtils';
import { formatMarkdownLabReport, type NotebookRunSnapshot } from '../../utils/notebook';

type TopoModelTab = 'ssh' | 'qwz';

interface TopologyModuleProps {
  onSaveSnapshot?: (snapshot: Omit<NotebookRunSnapshot, 'id' | 'timestamp'>) => void;
}

const THEORY_EQUATIONS = [
  {
    label: '1D SSH Tight-Binding Hamiltonian',
    formula: 'H_SSH = Σ_n (v_n c†_{nA} c_{nB} + w_n c†_{nB} c_{n+1,A} + h.c.)',
    description: 'Bipartite dimerized chain with chiral symmetry Γ H Γ = -H (Γ = σ_z ⊗ I_N).',
  },
  {
    label: 'Bulk Winding Number & Disorder Protection',
    formula: 'd(k) = (v + w cos k, w sin k),   ν = (1/2π) ∮ dθ(k) ∈ {0, 1}',
    description: 'Chiral-preserving hopping disorder (v_n = v + δv_n, w_n = w + δw_n) scatters bulk states while pinning E ≈ 0 edge modes until δt ~ |w - v| closes the bulk gap.',
  },
  {
    label: '2D QWZ Chern Insulator',
    formula: 'H_QWZ(k) = sin(k_x)σ_x + sin(k_y)σ_y + (m + cos k_x + cos k_y)σ_z',
    description: 'Topological phases C = +1 (-2 < m < 0) and C = -1 (0 < m < 2); trivial C = 0 for |m| > 2.',
  },
  {
    label: 'Fukui-Hatsugai-Suzuki Plaquette Chern',
    formula: 'C = (1/2πi) Σ_k ln [U_x(k) U_y(k+x̂) U_x*(k+ŷ) U_y*(k)]',
    description: 'Gauge-invariant lattice flux discretization yielding exact integer Chern numbers on coarse Brillouin zone grids.',
  },
];

export const TopologyModule: React.FC<TopologyModuleProps> = ({ onSaveSnapshot }) => {
  const [modelTab, setModelTab] = useState<TopoModelTab>('ssh');
  const [sshParams, setSshParams] = useState<SSHParams>(DEFAULT_SSH_PARAMS);
  const [qwzParams, setQwzParams] = useState<QWZParams>(DEFAULT_QWZ_PARAMS);
  const [selectedStateIdx, setSelectedStateIdx] = useState<number>(DEFAULT_SSH_PARAMS.numCells);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const sweepDirRef = useRef<number>(1);

  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const sshResult = useMemo(() => solveSSHModel(sshParams), [sshParams]);
  const qwzResult = useMemo(() => solveQWZModel(qwzParams), [qwzParams]);

  // Clamp selected state index when numCells changes; prefer first edge state if present
  const activeStateIndex = useMemo(() => {
    const dim = sshResult.states.length;
    if (selectedStateIdx >= 0 && selectedStateIdx < dim) {
      return selectedStateIdx;
    }
    const edge = sshResult.states.find((s) => s.isEdgeState);
    return edge ? edge.index : Math.floor(dim / 2);
  }, [sshResult, selectedStateIdx]);

  const activeState = sshResult.states[activeStateIndex];

  const stepSweep = useCallback(() => {
    if (modelTab === 'ssh') {
      setSshParams((prev) => {
        let nextV = prev.v + sweepDirRef.current * 0.04;
        if (nextV >= 2.2) {
          nextV = 2.2;
          sweepDirRef.current = -1;
        } else if (nextV <= 0.0) {
          nextV = 0.0;
          sweepDirRef.current = 1;
        }
        return { ...prev, v: Number(nextV.toFixed(2)) };
      });
    } else {
      setQwzParams((prev) => {
        let nextM = prev.mass + sweepDirRef.current * 0.08;
        if (nextM >= 3.2) {
          nextM = 3.2;
          sweepDirRef.current = -1;
        } else if (nextM <= -3.2) {
          nextM = -3.2;
          sweepDirRef.current = 1;
        }
        return { ...prev, mass: Number(nextM.toFixed(2)) };
      });
    }
  }, [modelTab]);

  useEffect(() => {
    if (!isSweeping) return;
    const id = window.setInterval(stepSweep, 65);
    return () => window.clearInterval(id);
  }, [isSweeping, stepSweep]);

  const drawSSHSpectrum = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const m = { top: 24, right: 18, bottom: 32, left: 50 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);
      const nStates = sshResult.energies.length;
      const maxE = Math.max(1.5, Math.abs(sshParams.v) + Math.abs(sshParams.w) + 0.3);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      // Zero energy line
      const zeroY = m.top + plotH * 0.5;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(m.left, zeroY);
      ctx.lineTo(m.left + plotW, zeroY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('SSH Energy Spectrum E_n (click state to inspect)', m.left, 5);

      // Ticks
      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(maxE.toFixed(1), m.left - 6, m.top + 6);
      ctx.fillText('0.0', m.left - 6, zeroY);
      ctx.fillText((-maxE).toFixed(1), m.left - 6, m.top + plotH - 6);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('Eigenstate Index n', m.left + plotW / 2, m.top + plotH + 10);

      for (let i = 0; i < nStates; i++) {
        const st = sshResult.states[i];
        const px = m.left + ((i + 0.5) / nStates) * plotW;
        const py = m.top + (1 - (st.energy + maxE) / (2 * maxE)) * plotH;
        const isSelected = i === activeStateIndex;

        ctx.beginPath();
        ctx.arc(px, py, isSelected ? 6 : st.isEdgeState ? 4.8 : 3.4, 0, Math.PI * 2);
        ctx.fillStyle = st.isEdgeState ? '#fbbf24' : '#38bdf8';
        ctx.fill();
        if (isSelected) {
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    },
    [sshResult, sshParams.v, sshParams.w, activeStateIndex]
  );

  const drawSSHStateDensity = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const m = { top: 24, right: 18, bottom: 32, left: 50 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      if (!activeState) return;
      const sites = activeState.probDensity;
      const nSites = sites.length;
      const maxP = Math.max(0.12, ...sites) * 1.1;

      const barW = Math.max(2, plotW / nSites - 2);
      for (let i = 0; i < nSites; i++) {
        const val = sites[i];
        const bh = (val / maxP) * plotH;
        const bx = m.left + (i / nSites) * plotW + 1;
        const by = m.top + plotH - bh;
        const isSublatticeA = i % 2 === 0;

        ctx.fillStyle = activeState.isEdgeState
          ? '#fbbf24'
          : isSublatticeA
          ? '#38bdf8'
          : '#a78bfa';
        ctx.fillRect(bx, by, barW, bh);
      }

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `Real-Space |ψ_${activeState.index}(x)|² (E = ${activeState.energy.toFixed(4)}${
          activeState.isEdgeState ? ' • EDGE MODE' : ''
        })`,
        m.left,
        5
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`Site index (A/B sublattices across ${sshParams.numCells} unit cells)`, m.left + plotW / 2, m.top + plotH + 10);
    },
    [activeState, sshParams.numCells]
  );

  const drawSSHDVectorLoop = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const m = { top: 24, right: 20, bottom: 30, left: 46 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const bound = Math.max(2.0, Math.abs(sshParams.v) + Math.abs(sshParams.w) + 0.4);
      const cx = m.left + plotW * 0.5;
      const cy = m.top + plotH * 0.5;
      const scale = Math.min(plotW, plotH) / (2 * bound);

      // Axes through (0, 0)
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(m.left, cy);
      ctx.lineTo(m.left + plotW, cy);
      ctx.moveTo(cx, m.top);
      ctx.lineTo(cx, m.top + plotH);
      ctx.stroke();

      // Origin marker (0, 0)
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = sshResult.windingNumber === 1 ? '#34d399' : '#fb7185';
      ctx.fill();

      // d(k) trajectory
      ctx.beginPath();
      sshResult.dLoop.forEach((pt, idx) => {
        const px = cx + pt.dx * scale;
        const py = cy - pt.dy * scale;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `Bulk Winding Loop (d_x, d_y) • ν = ${sshResult.windingNumber}`,
        m.left,
        5
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText('(0,0)', cx + 7, cy + 5);
    },
    [sshResult, sshParams.v, sshParams.w]
  );

  const drawQWZBerryHeatmap = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const m = { top: 24, right: 56, bottom: 32, left: 48 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const N = qwzResult.kAxis.length;
      let maxAbsOmega = 0.2;
      for (let i = 0; i < qwzResult.berryCurvature.length; i++) {
        const a = Math.abs(qwzResult.berryCurvature[i]);
        if (a > maxAbsOmega) maxAbsOmega = a;
      }

      const cellW = plotW / N;
      const cellH = plotH / N;
      for (let iy = 0; iy < N; iy++) {
        const py = m.top + (N - 1 - iy) * cellH;
        for (let ix = 0; ix < N; ix++) {
          const val = qwzResult.berryCurvature[iy * N + ix] / maxAbsOmega;
          const [r, g, b] = colorMapDiverging(val);
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(m.left + ix * cellW, py, Math.ceil(cellW), Math.ceil(cellH));
        }
      }

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `Berry Curvature Ω(k_x, k_y) • Chern C = ${qwzResult.chernNumber > 0 ? '+' : ''}${qwzResult.chernNumber}`,
        m.left,
        5
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('-π', m.left, m.top + plotH + 4);
      ctx.fillText('0', m.left + plotW / 2, m.top + plotH + 4);
      ctx.fillText('π', m.left + plotW, m.top + plotH + 4);
      ctx.fillText('k_x', m.left + plotW / 2, m.top + plotH + 16);

      // Diverging colorbar
      const cbX = m.left + plotW + 10;
      const cbW = 12;
      for (let y = 0; y < plotH; y++) {
        const t = 1 - (2 * y) / plotH;
        const [r, g, b] = colorMapDiverging(t);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(cbX, m.top + y, cbW, 2);
      }
      ctx.strokeRect(cbX, m.top, cbW, plotH);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+${maxAbsOmega.toFixed(1)}`, cbX + cbW + 4, m.top + 6);
      ctx.fillText('0', cbX + cbW + 4, m.top + plotH / 2);
      ctx.fillText(`-${maxAbsOmega.toFixed(1)}`, cbX + cbW + 4, m.top + plotH - 6);
    },
    [qwzResult]
  );

  const drawQWZBandSlice = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const N = qwzResult.kAxis.length;
      const midY = Math.floor(N / 2); // ky = 0
      const upperData: Array<{ x: number; y: number }> = [];
      const lowerData: Array<{ x: number; y: number }> = [];
      const upperDiagData: Array<{ x: number; y: number }> = [];
      const lowerDiagData: Array<{ x: number; y: number }> = [];

      for (let ix = 0; ix < N; ix++) {
        const k = qwzResult.kAxis[ix];
        const eSlice = qwzResult.energyUpper[midY * N + ix];
        const eDiag = qwzResult.energyUpper[ix * N + ix];
        upperData.push({ x: k, y: eSlice });
        lowerData.push({ x: k, y: -eSlice });
        upperDiagData.push({ x: k, y: eDiag });
        lowerDiagData.push({ x: k, y: -eDiag });
      }

      drawLinePlot(
        ctx,
        width,
        height,
        [
          { label: 'E+(kx, 0)', color: '#38bdf8', data: upperData },
          { label: 'E-(kx, 0)', color: '#fb7185', data: lowerData },
          { label: 'E+(k, k)', color: '#a78bfa', data: upperDiagData, dashed: true },
          { label: 'E-(k, k)', color: '#fbbf24', data: lowerDiagData, dashed: true },
        ],
        {
          title: 'QWZ Bulk Band Dispersion E_±(k) (k_y=0 & diagonal k_x=k_y)',
          xLabel: 'Momentum k',
          yLabel: 'Energy E',
          xMin: -Math.PI,
          xMax: Math.PI,
          yMin: -5.5,
          yMax: 5.5,
        }
      );
    },
    [qwzResult]
  );

  const handleSpectrumClick = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const canvas = primaryCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const plotW = Math.max(40, rect.width - 50 - 18);
    const frac = (x - 50) / plotW;
    if (frac >= 0 && frac <= 1) {
      const idx = Math.min(
        sshResult.states.length - 1,
        Math.max(0, Math.floor(frac * sshResult.states.length))
      );
      setSelectedStateIdx(idx);
    }
  };

  return (
    <div className="module-layout">
      <aside className="panel-card">
        <div className="panel-heading">
          <h2>Topological Materials</h2>
          <span className="panel-tag">{modelTab === 'ssh' ? '1D SSH' : '2D QWZ'}</span>
        </div>

        <div className="controls-stack">
          <div className="field-group">
            <span className="field-label">Lattice Model</span>
            <div className="segmented-group">
              <button
                type="button"
                className={`segmented-btn ${modelTab === 'ssh' ? 'active' : ''}`}
                onClick={() => {
                  setIsSweeping(false);
                  setModelTab('ssh');
                }}
              >
                1D SSH Chain
              </button>
              <button
                type="button"
                className={`segmented-btn ${modelTab === 'qwz' ? 'active' : ''}`}
                onClick={() => {
                  setIsSweeping(false);
                  setModelTab('qwz');
                }}
              >
                2D QWZ Chern
              </button>
            </div>
          </div>

          {modelTab === 'ssh' ? (
            <>
              <div className="field-group">
                <span className="field-label">Boundary Condition</span>
                <div className="segmented-group">
                  {(['open', 'periodic'] as BoundaryCondition[]).map((bc) => (
                    <button
                      key={bc}
                      type="button"
                      className={`segmented-btn ${sshParams.boundary === bc ? 'active' : ''}`}
                      onClick={() => setSshParams((p) => ({ ...p, boundary: bc }))}
                    >
                      {bc === 'open' ? 'Open (OBC)' : 'Periodic (PBC)'}
                    </button>
                  ))}
                </div>
              </div>

              <SliderControl
                label="Intracell Hopping v"
                value={sshParams.v}
                min={0}
                max={2.4}
                step={0.05}
                onChange={(v) => setSshParams((p) => ({ ...p, v }))}
              />
              <SliderControl
                label="Intercell Hopping w"
                value={sshParams.w}
                min={0}
                max={2.4}
                step={0.05}
                onChange={(w) => setSshParams((p) => ({ ...p, w }))}
              />
              <SliderControl
                label="Unit Cells N"
                value={sshParams.numCells}
                min={6}
                max={32}
                step={1}
                decimals={0}
                onChange={(numCells) => setSshParams((p) => ({ ...p, numCells }))}
              />
              <SliderControl
                label="Hopping Disorder δt"
                value={sshParams.disorder ?? 0}
                min={0}
                max={1.6}
                step={0.05}
                onChange={(disorder) => setSshParams((p) => ({ ...p, disorder }))}
              />
              <SliderControl
                label="Inspect Eigenstate n"
                value={activeStateIndex}
                min={0}
                max={Math.max(1, sshResult.states.length - 1)}
                step={1}
                decimals={0}
                onChange={(idx) => setSelectedStateIdx(idx)}
              />

              <div className="preset-row">
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => {
                    setSshParams({ v: 0.35, w: 1.35, numCells: 16, boundary: 'open', disorder: 0, disorderSeed: 42 });
                    setSelectedStateIdx(15);
                  }}
                >
                  Topological (|v| &lt; |w|)
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => setSshParams({ v: 1.35, w: 0.35, numCells: 16, boundary: 'open', disorder: 0, disorderSeed: 42 })}
                >
                  Trivial (|v| &gt; |w|)
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => {
                    setSshParams({ v: 0.35, w: 1.35, numCells: 16, boundary: 'open', disorder: 0.45, disorderSeed: (sshParams.disorderSeed ?? 42) + 1 });
                    setSelectedStateIdx(15);
                  }}
                >
                  Disorder Test (δt=0.45)
                </button>
              </div>

              <div className="formula-box">
                H_SSH = Σ (v c†_nA c_nB + w c†_nB c_(n+1)A + h.c.)
                <br />
                d_x(k) = v + w cos k, d_y(k) = w sin k. Topological edge modes emerge at E ≈ 0
                when |v| &lt; |w| under OBC.
              </div>
            </>
          ) : (
            <>
              <SliderControl
                label="Dirac Mass Parameter m"
                value={qwzParams.mass}
                min={-3.5}
                max={3.5}
                step={0.05}
                onChange={(mass) => setQwzParams((p) => ({ ...p, mass }))}
              />
              <SliderControl
                label="BZ Grid Resolution N_k"
                value={qwzParams.gridSize}
                min={16}
                max={56}
                step={4}
                decimals={0}
                onChange={(gridSize) => setQwzParams((p) => ({ ...p, gridSize }))}
              />

              <div className="preset-row">
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => setQwzParams((p) => ({ ...p, mass: -1.0 }))}
                >
                  C = +1 (m = -1.0)
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => setQwzParams((p) => ({ ...p, mass: 1.0 }))}
                >
                  C = -1 (m = +1.0)
                </button>
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => setQwzParams((p) => ({ ...p, mass: 2.6 }))}
                >
                  Trivial C = 0 (m = 2.6)
                </button>
              </div>

              <div className="formula-box">
                H_QWZ(k) = sin(k_x)σ_x + sin(k_y)σ_y + (m + cos k_x + cos k_y)σ_z
                <br />
                Chern number computed via gauge-invariant Fukui-Hatsugai-Suzuki plaquette flux
                sum over the 2D Brillouin zone.
              </div>
            </>
          )}
        </div>
      </aside>

      <div className="workspace-col">
        <TransportBar
          isRunning={isSweeping}
          onToggleRun={() => setIsSweeping((s) => !s)}
          onStep={stepSweep}
          onReset={() => {
            setIsSweeping(false);
            if (modelTab === 'ssh') {
              setSshParams(DEFAULT_SSH_PARAMS);
              setSelectedStateIdx(DEFAULT_SSH_PARAMS.numCells);
            } else {
              setQwzParams(DEFAULT_QWZ_PARAMS);
            }
          }}
          onSnapshot={
            onSaveSnapshot
              ? () => {
                  const snap: Omit<NotebookRunSnapshot, 'id' | 'timestamp'> =
                    modelTab === 'ssh'
                      ? {
                          moduleId: 'topology',
                          moduleName: 'Topological Materials (SSH)',
                          title: `SSH (v=${sshParams.v.toFixed(2)}, w=${sshParams.w.toFixed(2)}, δt=${(sshParams.disorder ?? 0).toFixed(2)})`,
                          parameters: {
                            model: 'SSH',
                            v: sshParams.v,
                            w: sshParams.w,
                            numCells: sshParams.numCells,
                            boundary: sshParams.boundary,
                            disorder: sshParams.disorder ?? 0,
                          },
                          kpis: {
                            windingNumber: sshResult.windingNumber,
                            bulkGap: sshResult.bulkGap,
                            edgeStatesCount: sshResult.states.filter((s) => s.isEdgeState).length,
                            zeroModeSplitting: sshResult.zeroModeSplitting,
                          },
                        }
                      : {
                          moduleId: 'topology',
                          moduleName: 'Topological Materials (QWZ)',
                          title: `QWZ Chern (m=${qwzParams.mass.toFixed(2)})`,
                          parameters: {
                            model: 'QWZ',
                            mass: qwzParams.mass,
                            gridSize: qwzParams.gridSize,
                          },
                          kpis: {
                            chernNumber: qwzResult.chernNumber,
                            rawChernSum: qwzResult.rawChernSum,
                            bandGap: qwzResult.bandGap,
                          },
                        };
                  onSaveSnapshot(snap);
                }
              : undefined
          }
          onExportCSV={() => {
            if (modelTab === 'ssh') {
              exportCSVTelemetry(
                'ssh-spectrum.csv',
                ['stateIndex', 'energy', 'isEdgeState'],
                sshResult.states.map((s) => [s.index, s.energy.toFixed(8), s.isEdgeState])
              );
            } else {
              const N = qwzResult.kAxis.length;
              const rows: Array<Array<string | number>> = [];
              for (let iy = 0; iy < N; iy++) {
                for (let ix = 0; ix < N; ix++) {
                  const idx = iy * N + ix;
                  rows.push([
                    qwzResult.kAxis[ix].toFixed(5),
                    qwzResult.kAxis[iy].toFixed(5),
                    qwzResult.energyUpper[idx].toFixed(6),
                    qwzResult.berryCurvature[idx].toFixed(6),
                  ]);
                }
              }
              exportCSVTelemetry('qwz-berry-curvature.csv', ['kx', 'ky', 'E_upper', 'Omega'], rows);
            }
          }}
          onExportJSON={() =>
            exportJSONTelemetry(
              modelTab === 'ssh' ? 'ssh-model.json' : 'qwz-model.json',
              modelTab === 'ssh'
                ? { model: 'SSH', sshResult }
                : {
                    model: 'QWZ',
                    params: qwzResult.params,
                    chernNumber: qwzResult.chernNumber,
                    rawChernSum: qwzResult.rawChernSum,
                    bandGap: qwzResult.bandGap,
                  }
            )
          }
          onExportMarkdown={() => {
            const snap: NotebookRunSnapshot =
              modelTab === 'ssh'
                ? {
                    id: 'current',
                    timestamp: new Date().toISOString(),
                    moduleId: 'topology',
                    moduleName: 'Topological Materials (SSH)',
                    title: `SSH Chain (v=${sshParams.v.toFixed(2)}, w=${sshParams.w.toFixed(2)})`,
                    parameters: { ...sshParams },
                    kpis: {
                      windingNumber: sshResult.windingNumber,
                      bulkGap: sshResult.bulkGap,
                      edgeStates: sshResult.states.filter((s) => s.isEdgeState).length,
                      zeroModeSplitting: sshResult.zeroModeSplitting,
                    },
                  }
                : {
                    id: 'current',
                    timestamp: new Date().toISOString(),
                    moduleId: 'topology',
                    moduleName: 'Topological Materials (QWZ)',
                    title: `QWZ Chern (m=${qwzParams.mass.toFixed(2)})`,
                    parameters: { ...qwzParams },
                    kpis: {
                      chernNumber: qwzResult.chernNumber,
                      rawChernSum: qwzResult.rawChernSum,
                      bandGap: qwzResult.bandGap,
                    },
                  };
            exportMarkdownReport(`topology-${modelTab}-report.md`, formatMarkdownLabReport([snap]));
          }}
          onExportPNG={() =>
            exportCanvasPNG(
              primaryCanvasRef.current,
              modelTab === 'ssh' ? 'ssh-spectrum.png' : 'qwz-berry-curvature.png'
            )
          }
        />

        {modelTab === 'ssh' ? (
          <>
            <div className="metrics-grid">
              <MetricTile
                label="Winding Number ν"
                value={sshResult.isCritical ? 'Critical' : String(sshResult.windingNumber)}
                accent={sshResult.windingNumber === 1 ? 'emerald' : 'rose'}
              />
              <MetricTile
                label="Phase"
                value={
                  sshResult.isCritical
                    ? 'Gapless'
                    : Math.abs(sshParams.v) < Math.abs(sshParams.w)
                    ? 'Topological'
                    : 'Trivial'
                }
                accent="amber"
              />
              <MetricTile label="Bulk Band Gap" value={sshResult.bulkGap.toFixed(3)} accent="cyan" />
              <MetricTile
                label="Edge States (E≈0)"
                value={String(sshResult.states.filter((s) => s.isEdgeState).length)}
                accent="violet"
              />
              <MetricTile
                label="Zero-Mode ΔE"
                value={sshResult.zeroModeSplitting.toExponential(2)}
                accent="amber"
              />
              <MetricTile
                label="Selected E_n"
                value={activeState ? activeState.energy.toFixed(4) : '0.0000'}
                accent="cyan"
              />
            </div>

            <div className="panel-card">
              <HiDPICanvas
                canvasRef={primaryCanvasRef}
                height={250}
                draw={drawSSHSpectrum}
                deps={[sshResult, activeStateIndex]}
                onPointerDown={handleSpectrumClick}
                ariaLabel="SSH chain energy spectrum"
              />
            </div>

            <div className="charts-grid-2">
              <div className="panel-card">
                <HiDPICanvas
                  height={245}
                  draw={drawSSHStateDensity}
                  deps={[activeState, sshParams.numCells]}
                  ariaLabel="SSH real-space probability density"
                />
              </div>
              <div className="panel-card">
                <HiDPICanvas
                  height={245}
                  draw={drawSSHDVectorLoop}
                  deps={[sshResult]}
                  ariaLabel="SSH bulk d(k) winding loop"
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="metrics-grid">
              <MetricTile
                label="FHS Chern Number C"
                value={`${qwzResult.chernNumber > 0 ? '+' : ''}${qwzResult.chernNumber}`}
                accent={qwzResult.chernNumber !== 0 ? 'emerald' : 'rose'}
              />
              <MetricTile label="Raw Flux / 2π" value={qwzResult.rawChernSum.toFixed(6)} accent="cyan" />
              <MetricTile label="Bulk Band Gap" value={qwzResult.bandGap.toFixed(4)} accent="amber" />
              <MetricTile label="Dirac Mass m" value={qwzParams.mass.toFixed(2)} accent="violet" />
              <MetricTile
                label="Phase Regime"
                value={
                  Math.abs(qwzParams.mass) > 2
                    ? 'Trivial Insulator'
                    : qwzParams.mass < 0
                    ? 'Chern Insulator (+1)'
                    : 'Chern Insulator (-1)'
                }
                accent="cyan"
              />
            </div>

            <div className="charts-grid-2">
              <div className="panel-card">
                <HiDPICanvas
                  canvasRef={primaryCanvasRef}
                  height={330}
                  draw={drawQWZBerryHeatmap}
                  deps={[qwzResult]}
                  ariaLabel="2D QWZ Berry curvature heatmap"
                />
              </div>
              <div className="panel-card">
                <HiDPICanvas
                  height={330}
                  draw={drawQWZBandSlice}
                  deps={[qwzResult]}
                  ariaLabel="QWZ bulk band dispersion"
                />
              </div>
            </div>
          </>
        )}

        <TheoryCard
          subtitle="SSH Disorder & QWZ Chern"
          equations={THEORY_EQUATIONS}
          notes={[
            'Try raising Hopping Disorder δt in the topological phase (v=0.35, w=1.35): bulk eigenstates scatter across energy, yet the two E ≈ 0 edge modes remain pinned until δt exceeds |w - v|.',
            'Click directly on any dot in the SSH Energy Spectrum to inspect its real-space probability density |ψ_n(x)|².',
          ]}
        />
      </div>
    </div>
  );
};
