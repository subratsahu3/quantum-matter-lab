import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeLindbladDiagnostics,
  computeTwoQubitDiagnostics,
  createInitialDensityMatrix,
  createInitialTwoQubitState,
  DEFAULT_LINDBLAD_PARAMS,
  DEFAULT_TWO_QUBIT_PARAMS,
  type DensityMatrix2x2,
  type DensityMatrix4x4,
  type InitialStatePreset,
  type LindbladDiagnostics,
  type LindbladParams,
  stepLindbladRK4,
  stepTwoQubitRK4,
  type TwoQubitDiagnostics,
  type TwoQubitParams,
  type TwoQubitPreset,
} from '../../physics/lindblad';
import { HiDPICanvas } from '../ui/HiDPICanvas';
import { MetricTile, SliderControl, TransportBar } from '../ui/ControlPanel';
import { TheoryCard } from '../ui/TheoryCard';
import { drawLinePlot } from '../../utils/canvasPlot';
import {
  exportCanvasPNG,
  exportCSVTelemetry,
  exportJSONTelemetry,
  exportMarkdownReport,
} from '../../utils/exportUtils';
import { formatMarkdownLabReport, type NotebookRunSnapshot } from '../../utils/notebook';

const MAX_HISTORY = 450;

type OpenQuantumMode = 'single' | 'twoQubit';

interface OpenQuantumModuleProps {
  onSaveSnapshot?: (snapshot: Omit<NotebookRunSnapshot, 'id' | 'timestamp'>) => void;
}

interface CameraAngles {
  yaw: number;
  pitch: number;
}

function project3D(
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number,
  cx: number,
  cy: number,
  radius: number
): { sx: number; sy: number; depth: number } {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x1 = x * cosY - y * sinY;
  const y1 = x * sinY + y * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const y2 = y1 * cosP - z * sinP;
  const z2 = y1 * sinP + z * cosP;

  const persp = 3.6 / (3.6 - y2 * 0.45);
  return {
    sx: cx + x1 * radius * persp,
    sy: cy - z2 * radius * persp,
    depth: y2,
  };
}

const THEORY_EQUATIONS = [
  {
    label: 'GKSL / Lindblad Master Equation',
    formula: 'dρ/dt = -i[H, ρ] + Σ_k γ_k (L_k ρ L_k† - ½{L_k† L_k, ρ})',
    description: 'Completely positive, trace-preserving Markovian evolution for single- and two-qubit open systems.',
  },
  {
    label: 'Wootters Concurrence (Two-Qubit)',
    formula: 'C(ρ) = max(0, λ₁ - λ₂ - λ₃ - λ₄),  λ_i = eig_i(√(√ρ ρ̃ √ρ))',
    description: 'Exact entanglement monotone where ρ̃ = (σ_y ⊗ σ_y) ρ* (σ_y ⊗ σ_y). C = 0 signals Entanglement Sudden Death.',
  },
  {
    label: 'Peres-Horodecki Negativity',
    formula: 'N(ρ) = (‖ρ^{T_B}‖₁ - 1) / 2 = Σ_{ν_i < 0} |ν_i|',
    description: 'Sum of negative eigenvalues of the partial transpose ρ^{T_B}; non-zero iff the two-qubit state is entangled.',
  },
  {
    label: 'Bell-State Fidelity & ESD',
    formula: 'F_{Φ⁺}(ρ) = ⟨Φ⁺|ρ|Φ⁺⟩ = ½(ρ₀₀,₀₀ + ρ₁₁,₁₁ + 2 Re ρ₀₀,₁₁)',
    description: 'Local thermal T₁ and dephasing T_φ can quench C(ρ) to 0 in finite time while coherences decay smoothly.',
  },
];

export const OpenQuantumModule: React.FC<OpenQuantumModuleProps> = ({ onSaveSnapshot }) => {
  const [qubitMode, setQubitMode] = useState<OpenQuantumMode>('single');

  // Single-qubit state
  const [params, setParams] = useState<LindbladParams>(DEFAULT_LINDBLAD_PARAMS);
  const [initialPreset, setInitialPreset] = useState<InitialStatePreset>('plusX');
  const [camera, setCamera] = useState<CameraAngles>({ yaw: 0.65, pitch: 0.35 });
  const stateRef = useRef<DensityMatrix2x2>(createInitialDensityMatrix('plusX'));
  const timeRef = useRef<number>(0);
  const historyRef = useRef<LindbladDiagnostics[]>([
    computeLindbladDiagnostics(stateRef.current, 0),
  ]);

  // Two-qubit state
  const [twoParams, setTwoParams] = useState<TwoQubitParams>(DEFAULT_TWO_QUBIT_PARAMS);
  const [twoPreset, setTwoPreset] = useState<TwoQubitPreset>('bellPhiPlus');
  const twoStateRef = useRef<DensityMatrix4x4>(createInitialTwoQubitState('bellPhiPlus'));
  const twoTimeRef = useRef<number>(0);
  const twoHistoryRef = useRef<TwoQubitDiagnostics[]>([
    computeTwoQubitDiagnostics(twoStateRef.current, 0),
  ]);

  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [, setTick] = useState<number>(0);

  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const resetSingle = useCallback(
    (preset: InitialStatePreset = initialPreset) => {
      const init = createInitialDensityMatrix(preset);
      stateRef.current = init;
      timeRef.current = 0;
      historyRef.current = [computeLindbladDiagnostics(init, 0)];
      setTick((v) => v + 1);
    },
    [initialPreset]
  );

  const resetTwoQubit = useCallback(
    (preset: TwoQubitPreset = twoPreset) => {
      const init = createInitialTwoQubitState(preset);
      twoStateRef.current = init;
      twoTimeRef.current = 0;
      twoHistoryRef.current = [computeTwoQubitDiagnostics(init, 0)];
      setTick((v) => v + 1);
    },
    [twoPreset]
  );

  const advanceSteps = useCallback(
    (stepsCount: number) => {
      if (qubitMode === 'single') {
        let rho = stateRef.current;
        let t = timeRef.current;
        const hist = historyRef.current;

        for (let i = 0; i < stepsCount; i++) {
          rho = stepLindbladRK4(rho, params);
          t += params.dt;
          hist.push(computeLindbladDiagnostics(rho, t));
        }
        if (hist.length > MAX_HISTORY) {
          hist.splice(0, hist.length - MAX_HISTORY);
        }
        stateRef.current = rho;
        timeRef.current = t;
      } else {
        let rho = twoStateRef.current;
        let t = twoTimeRef.current;
        const hist = twoHistoryRef.current;

        for (let i = 0; i < stepsCount; i++) {
          rho = stepTwoQubitRK4(rho, twoParams);
          t += twoParams.dt;
          hist.push(computeTwoQubitDiagnostics(rho, t));
        }
        if (hist.length > MAX_HISTORY) {
          hist.splice(0, hist.length - MAX_HISTORY);
        }
        twoStateRef.current = rho;
        twoTimeRef.current = t;
      }
      setTick((v) => v + 1);
    },
    [qubitMode, params, twoParams]
  );

  useEffect(() => {
    if (!isRunning) return;
    let rafId = 0;
    let frameCounter = 0;

    const loop = (): void => {
      frameCounter += 1;
      if (frameCounter % 2 === 0) {
        advanceSteps(2);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [isRunning, advanceSteps]);

  const history = historyRef.current;
  const latest = history[history.length - 1];

  const twoHistory = twoHistoryRef.current;
  const twoLatest = twoHistory[twoHistory.length - 1];
  const twoState = twoStateRef.current;

  const drawBlochSphere = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.52;
      const radius = Math.min(width, height) * 0.35;
      const { yaw, pitch } = camera;

      const grad = ctx.createRadialGradient(
        cx - radius * 0.28,
        cy - radius * 0.28,
        radius * 0.1,
        cx,
        cy,
        radius
      );
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
      grad.addColorStop(0.7, 'rgba(15, 23, 42, 0.35)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.06)');

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      const rMag = Math.hypot(latest.blochX, latest.blochY, latest.blochZ);
      if (rMag < 0.985 && rMag > 0.03) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * rMag, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      const drawRing = (pts: Array<[number, number, number]>, stroke: string): void => {
        ctx.beginPath();
        pts.forEach(([x, y, z], idx) => {
          const p = project3D(x, y, z, yaw, pitch, cx, cy, radius);
          if (idx === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        });
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1;
        ctx.stroke();
      };

      const eqPts: Array<[number, number, number]> = [];
      const mer1: Array<[number, number, number]> = [];
      const mer2: Array<[number, number, number]> = [];
      for (let i = 0; i <= 64; i++) {
        const a = (i / 64) * Math.PI * 2;
        eqPts.push([Math.cos(a), Math.sin(a), 0]);
        mer1.push([Math.cos(a), 0, Math.sin(a)]);
        mer2.push([0, Math.cos(a), Math.sin(a)]);
      }
      drawRing(eqPts, 'rgba(56, 189, 248, 0.22)');
      drawRing(mer1, 'rgba(148, 163, 184, 0.14)');
      drawRing(mer2, 'rgba(148, 163, 184, 0.14)');

      const axes: Array<{
        from: [number, number, number];
        to: [number, number, number];
        label: string;
        negLabel?: string;
        color: string;
      }> = [
        { from: [-1.15, 0, 0], to: [1.15, 0, 0], label: '+X |+⟩', color: '#94a3b8' },
        { from: [0, -1.15, 0], to: [0, 1.15, 0], label: '+Y |+i⟩', color: '#94a3b8' },
        { from: [0, 0, -1.18], to: [0, 0, 1.18], label: '|0⟩ (+Z)', negLabel: '|1⟩ (-Z)', color: '#cbd5e1' },
      ];

      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      for (const ax of axes) {
        const p0 = project3D(...ax.from, yaw, pitch, cx, cy, radius);
        const p1 = project3D(...ax.to, yaw, pitch, cx, cy, radius);
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = ax.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ax.label, p1.sx, p1.sy);
        if (ax.negLabel) {
          ctx.fillText(ax.negLabel, p0.sx, p0.sy);
        }
      }

      if (history.length > 1) {
        for (let i = 1; i < history.length; i++) {
          const prev = history[i - 1];
          const curr = history[i];
          const p0 = project3D(prev.blochX, prev.blochY, prev.blochZ, yaw, pitch, cx, cy, radius);
          const p1 = project3D(curr.blochX, curr.blochY, curr.blochZ, yaw, pitch, cx, cy, radius);
          const alpha = 0.12 + 0.85 * (i / history.length);
          ctx.beginPath();
          ctx.moveTo(p0.sx, p0.sy);
          ctx.lineTo(p1.sx, p1.sy);
          ctx.strokeStyle = `rgba(56, 189, 248, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }

      const origin = project3D(0, 0, 0, yaw, pitch, cx, cy, radius);
      const tip = project3D(
        latest.blochX,
        latest.blochY,
        latest.blochZ,
        yaw,
        pitch,
        cx,
        cy,
        radius
      );

      ctx.beginPath();
      ctx.moveTo(origin.sx, origin.sy);
      ctx.lineTo(tip.sx, tip.sy);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(tip.sx, tip.sy, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
      ctx.strokeStyle = '#080d1a';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '11px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Drag to rotate Bloch sphere • |r| = ' + rMag.toFixed(3), 12, 10);
    },
    [camera, history, latest]
  );

  const drawDensityMatrix4x4 = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const basisLabels = ['|00⟩', '|01⟩', '|10⟩', '|11⟩'];
      const gridSize = Math.min(width - 180, height - 66);
      const cell = Math.max(36, gridSize / 4);
      const totalGrid = cell * 4;
      const startX = Math.max(48, (width - totalGrid - 135) * 0.5);
      const startY = 38;

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Two-Qubit Density Matrix |ρ_ij| & Quantum Phase (4×4)', startX, 10);

      for (let r = 0; r < 4; r++) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(basisLabels[r], startX - 8, startY + (r + 0.5) * cell);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(basisLabels[r], startX + (r + 0.5) * cell, startY - 4);

        for (let c = 0; c < 4; c++) {
          const idx = r * 4 + c;
          const re = twoState.re[idx];
          const im = twoState.im[idx];
          const mag = Math.hypot(re, im);
          const phase = Math.atan2(im, re);
          const hue = r === c ? 198 : ((phase + Math.PI) / (2 * Math.PI)) * 360;
          const intensity = Math.min(1, mag * 1.35);

          const x = startX + c * cell;
          const y = startY + r * cell;

          ctx.fillStyle = `rgba(15, 23, 42, 0.9)`;
          ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);

          if (mag > 1e-4) {
            ctx.fillStyle =
              r === c
                ? `rgba(56, 189, 248, ${(0.15 + 0.65 * intensity).toFixed(2)})`
                : `hsla(${hue.toFixed(0)}, 82%, 56%, ${(0.15 + 0.65 * intensity).toFixed(2)})`;
            const barH = Math.max(4, (cell - 6) * Math.min(1, mag * 1.4));
            ctx.fillRect(x + 3, y + cell - 3 - barH, cell - 6, barH);
          }

          ctx.strokeStyle =
            r === c ? 'rgba(56, 189, 248, 0.45)' : 'rgba(148, 163, 184, 0.22)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 1, y + 1, cell - 2, cell - 2);

          ctx.fillStyle = mag > 0.08 ? '#f8fafc' : '#64748b';
          ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(mag.toFixed(3), x + cell * 0.5, y + cell * 0.46);
        }
      }

      // Right-side Entanglement & ESD status panel
      const panelX = startX + totalGrid + 20;
      const panelW = Math.max(120, width - panelX - 16);
      if (panelW >= 110) {
        const isESD = twoLatest.concurrence <= 1e-4 && twoLatest.bellCoherence > 0.02;
        const isEntangled = twoLatest.concurrence > 1e-4;

        ctx.fillStyle = '#0f172a';
        ctx.fillRect(panelX, startY, panelW, totalGrid);
        ctx.strokeStyle = isESD
          ? 'rgba(251, 113, 133, 0.55)'
          : isEntangled
          ? 'rgba(52, 211, 153, 0.45)'
          : 'rgba(148, 163, 184, 0.25)';
        ctx.strokeRect(panelX, startY, panelW, totalGrid);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = '700 11.5px Inter, system-ui, sans-serif';
        ctx.fillStyle = isESD ? '#fb7185' : isEntangled ? '#34d399' : '#94a3b8';
        ctx.fillText(
          isESD ? 'ESD: C(ρ) = 0' : isEntangled ? 'ENTANGLED' : 'SEPARABLE',
          panelX + 12,
          startY + 12
        );

        const stats: Array<[string, string, string]> = [
          ['Concurrence C', twoLatest.concurrence.toFixed(4), '#fbbf24'],
          ['Negativity N', twoLatest.negativity.toFixed(4), '#a78bfa'],
          ['Bell Coh. 2|ρ|', twoLatest.bellCoherence.toFixed(4), '#34d399'],
          ['F(Φ⁺)', twoLatest.bellPhiPlusFidelity.toFixed(4), '#38bdf8'],
          ['Purity Tr(ρ²)', twoLatest.purity.toFixed(4), '#cbd5e1'],
        ];

        stats.forEach(([label, val, col], idx) => {
          const sy = startY + 42 + idx * 36;
          if (sy + 26 > startY + totalGrid) return;
          ctx.fillStyle = '#94a3b8';
          ctx.font = '10px Inter, system-ui, sans-serif';
          ctx.fillText(label, panelX + 12, sy);
          ctx.fillStyle = col;
          ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillText(val, panelX + 12, sy + 13);
        });
      }
    },
    [twoState, twoLatest]
  );

  const drawPopulationsChart = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      drawLinePlot(
        ctx,
        width,
        height,
        [
          {
            label: 'ρ₀₀',
            color: '#38bdf8',
            data: history.map((d) => ({ x: d.t, y: d.rho00 })),
          },
          {
            label: 'ρ₁₁',
            color: '#fb7185',
            data: history.map((d) => ({ x: d.t, y: d.rho11 })),
          },
          {
            label: '|ρ₀₁|',
            color: '#34d399',
            data: history.map((d) => ({ x: d.t, y: d.coherence })),
            dashed: true,
          },
        ],
        {
          title: 'Populations & Coherence',
          xLabel: 'Time t',
          yLabel: 'Value',
          yMin: 0,
          yMax: 1.02,
        }
      );
    },
    [history]
  );

  const drawPurityEntropyChart = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      drawLinePlot(
        ctx,
        width,
        height,
        [
          {
            label: 'Purity Tr(ρ²)',
            color: '#fbbf24',
            data: history.map((d) => ({ x: d.t, y: d.purity })),
          },
          {
            label: 'Entropy S(ρ)',
            color: '#a78bfa',
            data: history.map((d) => ({ x: d.t, y: d.entropy })),
          },
        ],
        {
          title: 'Purity & von Neumann Entropy (bits)',
          xLabel: 'Time t',
          yLabel: 'Measure',
          yMin: 0,
          yMax: 1.05,
        }
      );
    },
    [history]
  );

  const drawEntanglementChart = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      drawLinePlot(
        ctx,
        width,
        height,
        [
          {
            label: 'Concurrence C(ρ)',
            color: '#fbbf24',
            data: twoHistory.map((d) => ({ x: d.t, y: d.concurrence })),
            lineWidth: 2.4,
          },
          {
            label: '2·Negativity 2N(ρ)',
            color: '#a78bfa',
            data: twoHistory.map((d) => ({ x: d.t, y: 2 * d.negativity })),
            lineWidth: 2.0,
          },
          {
            label: 'Bell Coherence 2|ρ_ij|',
            color: '#34d399',
            data: twoHistory.map((d) => ({ x: d.t, y: d.bellCoherence })),
            dashed: true,
            lineWidth: 1.8,
          },
        ],
        {
          title: 'Entanglement Sudden Death (ESD) vs Coherence Decay',
          xLabel: 'Time t',
          yLabel: 'Entanglement / Coh.',
          yMin: 0,
          yMax: 1.04,
        }
      );
    },
    [twoHistory]
  );

  const drawTwoQubitFidelityChart = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      drawLinePlot(
        ctx,
        width,
        height,
        [
          {
            label: 'Fidelity ⟨Φ⁺|ρ|Φ⁺⟩',
            color: '#38bdf8',
            data: twoHistory.map((d) => ({ x: d.t, y: d.bellPhiPlusFidelity })),
          },
          {
            label: 'Purity Tr(ρ²)',
            color: '#fbbf24',
            data: twoHistory.map((d) => ({ x: d.t, y: d.purity })),
          },
          {
            label: 'Entropy S(ρ)/2',
            color: '#fb7185',
            data: twoHistory.map((d) => ({ x: d.t, y: 0.5 * d.entropy })),
            dashed: true,
          },
        ],
        {
          title: 'Bell Fidelity, Purity & Normalized Entropy',
          xLabel: 'Time t',
          yLabel: 'Measure',
          yMin: 0,
          yMax: 1.04,
        }
      );
    },
    [twoHistory]
  );

  const buildSnapshot = (): Omit<NotebookRunSnapshot, 'id' | 'timestamp'> => {
    if (qubitMode === 'single') {
      return {
        moduleId: 'lindblad',
        moduleName: 'Open Quantum Systems (1Q)',
        title: `1Q Lindblad (${initialPreset})`,
        parameters: {
          mode: 'single-qubit',
          preset: initialPreset,
          detuning: params.detuning,
          rabiFreq: params.rabiFreq,
          t1: params.t1,
          tPhi: params.tPhi,
          nThermal: params.nThermal,
        },
        kpis: {
          t: latest.t,
          rho00: latest.rho00,
          coherence: latest.coherence,
          purity: latest.purity,
          entropy_bits: latest.entropy,
        },
      };
    }
    return {
      moduleId: 'lindblad',
      moduleName: 'Open Quantum Systems (2Q)',
      title: `2Q Entanglement (${twoPreset})`,
      parameters: {
        mode: 'two-qubit',
        preset: twoPreset,
        couplingJ: twoParams.couplingJ,
        t1: twoParams.t1,
        tPhi: twoParams.tPhi,
        nThermal: twoParams.nThermal,
      },
      kpis: {
        t: twoLatest.t,
        concurrence: twoLatest.concurrence,
        negativity: twoLatest.negativity,
        bellPhiPlusFidelity: twoLatest.bellPhiPlusFidelity,
        bellCoherence: twoLatest.bellCoherence,
      },
    };
  };

  const handleExportCSV = (): void => {
    if (qubitMode === 'single') {
      exportCSVTelemetry(
        'lindblad-1q-telemetry.csv',
        ['t', 'rho00', 'rho11', 'coherence', 'blochX', 'blochY', 'blochZ', 'trace', 'purity', 'entropy_bits'],
        history.map((d) => [
          d.t.toFixed(5),
          d.rho00.toFixed(6),
          d.rho11.toFixed(6),
          d.coherence.toFixed(6),
          d.blochX.toFixed(6),
          d.blochY.toFixed(6),
          d.blochZ.toFixed(6),
          d.trace.toFixed(8),
          d.purity.toFixed(6),
          d.entropy.toFixed(6),
        ])
      );
    } else {
      exportCSVTelemetry(
        'lindblad-2q-entanglement.csv',
        ['t', 'p00', 'p01', 'p10', 'p11', 'concurrence', 'negativity', 'bellPhiPlusFidelity', 'bellCoherence', 'trace', 'purity', 'entropy_bits'],
        twoHistory.map((d) => [
          d.t.toFixed(5),
          d.p00.toFixed(6),
          d.p01.toFixed(6),
          d.p10.toFixed(6),
          d.p11.toFixed(6),
          d.concurrence.toFixed(6),
          d.negativity.toFixed(6),
          d.bellPhiPlusFidelity.toFixed(6),
          d.bellCoherence.toFixed(6),
          d.trace.toFixed(8),
          d.purity.toFixed(6),
          d.entropy.toFixed(6),
        ])
      );
    }
  };

  const handleExportJSON = (): void => {
    if (qubitMode === 'single') {
      exportJSONTelemetry('lindblad-1q-telemetry.json', {
        module: 'Open Quantum Systems (1Q Lindblad)',
        params,
        initialPreset,
        latest,
        history,
      });
    } else {
      exportJSONTelemetry('lindblad-2q-entanglement.json', {
        module: 'Open Quantum Systems (2Q Entanglement)',
        params: twoParams,
        preset: twoPreset,
        latest: twoLatest,
        history: twoHistory,
      });
    }
  };

  const handleExportMD = (): void => {
    const snap = buildSnapshot();
    const md = formatMarkdownLabReport([
      {
        ...snap,
        id: 'current',
        timestamp: new Date().toISOString(),
      },
    ]);
    exportMarkdownReport(`lindblad-${qubitMode}-report.md`, md);
  };

  const applyPreset = (name: 'rabi' | 't1Decay' | 'dephasing' | 'thermal'): void => {
    if (name === 'rabi') {
      setParams({ detuning: 0, rabiFreq: 3.2, t1: 120, tPhi: 120, nThermal: 0, dt: 0.025 });
      setInitialPreset('ground');
      resetSingle('ground');
    } else if (name === 't1Decay') {
      setParams({ detuning: 0, rabiFreq: 0, t1: 4.5, tPhi: 120, nThermal: 0, dt: 0.025 });
      setInitialPreset('excited');
      resetSingle('excited');
    } else if (name === 'dephasing') {
      setParams({ detuning: 1.4, rabiFreq: 0, t1: 120, tPhi: 3.5, nThermal: 0, dt: 0.025 });
      setInitialPreset('plusX');
      resetSingle('plusX');
    } else {
      setParams({ detuning: 0.4, rabiFreq: 2.2, t1: 5.0, tPhi: 6.0, nThermal: 0.35, dt: 0.025 });
      setInitialPreset('excited');
      resetSingle('excited');
    }
    setIsRunning(true);
  };

  const applyTwoQubitPreset = (name: 'esdThermal' | 'esdZeroT' | 'werner' | 'exchange'): void => {
    if (name === 'esdThermal') {
      setTwoParams({
        detuningA: 0,
        detuningB: 0,
        rabiFreq: 0,
        couplingJ: 0,
        t1: 5.0,
        tPhi: 8.0,
        nThermal: 0.28,
        dt: 0.025,
      });
      setTwoPreset('bellPhiPlus');
      resetTwoQubit('bellPhiPlus');
    } else if (name === 'esdZeroT') {
      setTwoParams({
        detuningA: 0,
        detuningB: 0,
        rabiFreq: 0,
        couplingJ: 0,
        t1: 4.5,
        tPhi: 120,
        nThermal: 0,
        dt: 0.025,
      });
      setTwoPreset('esdAsymmetric');
      resetTwoQubit('esdAsymmetric');
    } else if (name === 'werner') {
      setTwoParams({
        detuningA: 0.3,
        detuningB: -0.3,
        rabiFreq: 0,
        couplingJ: 0,
        t1: 6.0,
        tPhi: 6.0,
        nThermal: 0.12,
        dt: 0.025,
      });
      setTwoPreset('werner');
      resetTwoQubit('werner');
    } else {
      setTwoParams({
        detuningA: 0.2,
        detuningB: -0.2,
        rabiFreq: 1.4,
        couplingJ: 1.8,
        t1: 12.0,
        tPhi: 15.0,
        nThermal: 0.05,
        dt: 0.025,
      });
      setTwoPreset('bellPsiPlus');
      resetTwoQubit('bellPsiPlus');
    }
    setIsRunning(true);
  };

  return (
    <div className="module-layout">
      <aside className="panel-card">
        <div className="panel-heading">
          <h2>Lindblad Controls</h2>
          <span className="panel-tag">{qubitMode === 'single' ? '2×2 RK4' : '4×4 RK4'}</span>
        </div>

        <div className="controls-stack">
          <div className="field-group">
            <span className="field-label">System Dimension</span>
            <div className="segmented-group">
              <button
                type="button"
                className={`segmented-btn ${qubitMode === 'single' ? 'active' : ''}`}
                onClick={() => setQubitMode('single')}
              >
                1-Qubit Bloch
              </button>
              <button
                type="button"
                className={`segmented-btn ${qubitMode === 'twoQubit' ? 'active' : ''}`}
                onClick={() => setQubitMode('twoQubit')}
              >
                2-Qubit Bell / ESD
              </button>
            </div>
          </div>

          {qubitMode === 'single' ? (
            <>
              <div className="field-group">
                <span className="field-label">Initial State ρ(0)</span>
                <select
                  className="select-input"
                  value={initialPreset}
                  onChange={(e) => {
                    const val = e.target.value as InitialStatePreset;
                    setInitialPreset(val);
                    resetSingle(val);
                  }}
                >
                  <option value="ground">|0⟩ Ground (+Z)</option>
                  <option value="excited">|1⟩ Excited (-Z)</option>
                  <option value="plusX">|+⟩ Superposition (+X)</option>
                  <option value="plusY">|+i⟩ Superposition (+Y)</option>
                  <option value="mixed">Mixed State (r = 0.5)</option>
                </select>
              </div>

              <div className="field-group">
                <span className="field-label">Quick Physics Presets</span>
                <div className="preset-row">
                  <button type="button" className="preset-chip" onClick={() => applyPreset('rabi')}>
                    Coherent Rabi
                  </button>
                  <button type="button" className="preset-chip" onClick={() => applyPreset('t1Decay')}>
                    T₁ Relaxation
                  </button>
                  <button type="button" className="preset-chip" onClick={() => applyPreset('dephasing')}>
                    Pure Dephasing T_φ
                  </button>
                  <button type="button" className="preset-chip" onClick={() => applyPreset('thermal')}>
                    Thermal Bath
                  </button>
                </div>
              </div>

              <SliderControl
                label="Detuning Δ"
                value={params.detuning}
                min={-8}
                max={8}
                step={0.1}
                onChange={(v) => setParams((p) => ({ ...p, detuning: v }))}
              />
              <SliderControl
                label="Rabi Drive Ω"
                value={params.rabiFreq}
                min={0}
                max={8}
                step={0.1}
                onChange={(v) => setParams((p) => ({ ...p, rabiFreq: v }))}
              />
              <SliderControl
                label="Relaxation T₁"
                value={Math.min(120, params.t1)}
                min={0.5}
                max={120}
                step={0.5}
                onChange={(v) => setParams((p) => ({ ...p, t1: v }))}
              />
              <SliderControl
                label="Pure Dephasing T_φ"
                value={Math.min(120, params.tPhi)}
                min={0.5}
                max={120}
                step={0.5}
                onChange={(v) => setParams((p) => ({ ...p, tPhi: v }))}
              />
              <SliderControl
                label="Thermal Bath n_th"
                value={params.nThermal}
                min={0}
                max={2}
                step={0.02}
                onChange={(v) => setParams((p) => ({ ...p, nThermal: v }))}
              />
              <SliderControl
                label="Time Step dt"
                value={params.dt}
                min={0.005}
                max={0.06}
                step={0.005}
                decimals={3}
                onChange={(v) => setParams((p) => ({ ...p, dt: v }))}
              />
            </>
          ) : (
            <>
              <div className="field-group">
                <span className="field-label">Initial Two-Qubit State ρ₄ₓ₄(0)</span>
                <select
                  className="select-input"
                  value={twoPreset}
                  onChange={(e) => {
                    const val = e.target.value as TwoQubitPreset;
                    setTwoPreset(val);
                    resetTwoQubit(val);
                  }}
                >
                  <option value="bellPhiPlus">|Φ⁺⟩ = (|00⟩ + |11⟩)/√2</option>
                  <option value="esdAsymmetric">Yu-Eberly ESD (√0.2|00⟩ + √0.8|11⟩)</option>
                  <option value="werner">Werner Mixed State (p = 0.82)</option>
                  <option value="bellPsiPlus">|Ψ⁺⟩ = (|01⟩ + |10⟩)/√2</option>
                  <option value="bellPhiMinus">|Φ⁻⟩ = (|00⟩ - |11⟩)/√2</option>
                  <option value="separablePlus">Separable |++⟩</option>
                </select>
              </div>

              <div className="field-group">
                <span className="field-label">Entanglement &amp; ESD Presets</span>
                <div className="preset-row">
                  <button type="button" className="preset-chip" onClick={() => applyTwoQubitPreset('esdThermal')}>
                    ESD (Thermal Φ⁺)
                  </button>
                  <button type="button" className="preset-chip" onClick={() => applyTwoQubitPreset('esdZeroT')}>
                    Yu-Eberly ESD (T=0)
                  </button>
                  <button type="button" className="preset-chip" onClick={() => applyTwoQubitPreset('werner')}>
                    Werner Decay
                  </button>
                  <button type="button" className="preset-chip" onClick={() => applyTwoQubitPreset('exchange')}>
                    Exchange J Coupling
                  </button>
                </div>
              </div>

              <SliderControl
                label="Local Relaxation T₁ (A & B)"
                value={Math.min(120, twoParams.t1)}
                min={0.5}
                max={120}
                step={0.5}
                onChange={(v) => setTwoParams((p) => ({ ...p, t1: v }))}
              />
              <SliderControl
                label="Local Dephasing T_φ (A & B)"
                value={Math.min(120, twoParams.tPhi)}
                min={0.5}
                max={120}
                step={0.5}
                onChange={(v) => setTwoParams((p) => ({ ...p, tPhi: v }))}
              />
              <SliderControl
                label="Thermal Bath n_th"
                value={twoParams.nThermal}
                min={0}
                max={2}
                step={0.02}
                onChange={(v) => setTwoParams((p) => ({ ...p, nThermal: v }))}
              />
              <SliderControl
                label="Exchange Coupling J"
                value={twoParams.couplingJ}
                min={-4}
                max={4}
                step={0.1}
                onChange={(v) => setTwoParams((p) => ({ ...p, couplingJ: v }))}
              />
              <SliderControl
                label="Local Rabi Drive Ω"
                value={twoParams.rabiFreq}
                min={0}
                max={6}
                step={0.1}
                onChange={(v) => setTwoParams((p) => ({ ...p, rabiFreq: v }))}
              />
              <SliderControl
                label="Detuning Δ_A"
                value={twoParams.detuningA}
                min={-5}
                max={5}
                step={0.1}
                onChange={(v) => setTwoParams((p) => ({ ...p, detuningA: v }))}
              />
            </>
          )}

          <div className="formula-box">
            {qubitMode === 'single'
              ? 'dρ/dt = -i[H, ρ] + Σ γ_k (L_k ρ L_k† - ½{L_k† L_k, ρ})'
              : 'ρ₄ₓ₄: Local σ₋, σ₊, σ_z baths on both qubits • C(ρ) & N(ρ) reveal finite-time ESD'}
          </div>
        </div>
      </aside>

      <div className="workspace-col">
        <TransportBar
          isRunning={isRunning}
          onToggleRun={() => setIsRunning((r) => !r)}
          onStep={() => advanceSteps(1)}
          onReset={() => (qubitMode === 'single' ? resetSingle() : resetTwoQubit())}
          onSnapshot={onSaveSnapshot ? () => onSaveSnapshot(buildSnapshot()) : undefined}
          onExportCSV={handleExportCSV}
          onExportJSON={handleExportJSON}
          onExportMarkdown={handleExportMD}
          onExportPNG={() =>
            exportCanvasPNG(
              primaryCanvasRef.current,
              qubitMode === 'single' ? 'bloch-sphere.png' : 'two-qubit-density.png'
            )
          }
        />

        {qubitMode === 'single' ? (
          <>
            <div className="metrics-grid">
              <MetricTile label="Time t" value={latest.t.toFixed(2)} accent="cyan" />
              <MetricTile label="Pop ρ₀₀ / ρ₁₁" value={`${latest.rho00.toFixed(3)} / ${latest.rho11.toFixed(3)}`} accent="rose" />
              <MetricTile label="Coherence |ρ₀₁|" value={latest.coherence.toFixed(4)} accent="emerald" />
              <MetricTile label="Purity Tr(ρ²)" value={latest.purity.toFixed(4)} accent="amber" />
              <MetricTile label="Entropy S(ρ)" value={`${latest.entropy.toFixed(4)} b`} accent="violet" />
              <MetricTile label="Trace Tr(ρ)" value={latest.trace.toFixed(6)} accent="cyan" />
            </div>

            <div className="panel-card">
              <div className="panel-heading">
                <h3>3D Bloch Sphere Trajectory</h3>
                <span className="panel-tag">r = ({latest.blochX.toFixed(2)}, {latest.blochY.toFixed(2)}, {latest.blochZ.toFixed(2)})</span>
              </div>
              <HiDPICanvas
                canvasRef={primaryCanvasRef}
                height={330}
                draw={drawBlochSphere}
                deps={[camera, latest, history.length]}
                ariaLabel="Interactive 3D Bloch sphere trajectory"
                onPointerDown={(e) => {
                  dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
                  (e.target as HTMLElement).setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!dragRef.current.active) return;
                  const dx = e.clientX - dragRef.current.lastX;
                  const dy = e.clientY - dragRef.current.lastY;
                  dragRef.current.lastX = e.clientX;
                  dragRef.current.lastY = e.clientY;
                  setCamera((c) => ({
                    yaw: c.yaw + dx * 0.01,
                    pitch: Math.max(-1.4, Math.min(1.4, c.pitch + dy * 0.01)),
                  }));
                }}
                onPointerUp={() => {
                  dragRef.current.active = false;
                }}
                onPointerLeave={() => {
                  dragRef.current.active = false;
                }}
              />
            </div>

            <div className="charts-grid-2">
              <div className="panel-card">
                <HiDPICanvas
                  height={235}
                  draw={drawPopulationsChart}
                  deps={[history.length, latest.t]}
                  ariaLabel="Populations and coherence time series"
                />
                <div className="legend-row">
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#38bdf8' }} /> ρ₀₀</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#fb7185' }} /> ρ₁₁</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> |ρ₀₁|</span>
                </div>
              </div>

              <div className="panel-card">
                <HiDPICanvas
                  height={235}
                  draw={drawPurityEntropyChart}
                  deps={[history.length, latest.t]}
                  ariaLabel="Purity and von Neumann entropy time series"
                />
                <div className="legend-row">
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> Purity Tr(ρ²)</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#a78bfa' }} /> Entropy S(ρ)</span>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="metrics-grid">
              <MetricTile label="Time t" value={twoLatest.t.toFixed(2)} accent="cyan" />
              <MetricTile label="Concurrence C(ρ)" value={twoLatest.concurrence.toFixed(4)} accent="amber" />
              <MetricTile label="Negativity N(ρ)" value={twoLatest.negativity.toFixed(4)} accent="violet" />
              <MetricTile label="Fidelity ⟨Φ⁺|ρ|Φ⁺⟩" value={twoLatest.bellPhiPlusFidelity.toFixed(4)} accent="cyan" />
              <MetricTile label="Bell Coherence" value={twoLatest.bellCoherence.toFixed(4)} accent="emerald" />
              <MetricTile label="Trace Tr(ρ)" value={twoLatest.trace.toFixed(6)} accent="rose" />
            </div>

            <div className="panel-card">
              <HiDPICanvas
                canvasRef={primaryCanvasRef}
                height={310}
                draw={drawDensityMatrix4x4}
                deps={[twoLatest, twoHistory.length]}
                ariaLabel="Two-qubit 4x4 density matrix magnitude and phase visualization"
              />
            </div>

            <div className="charts-grid-2">
              <div className="panel-card">
                <HiDPICanvas
                  height={245}
                  draw={drawEntanglementChart}
                  deps={[twoHistory.length, twoLatest.t]}
                  ariaLabel="Concurrence and Negativity Entanglement Sudden Death versus coherence decay"
                />
                <div className="legend-row">
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> Concurrence C(ρ)</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#a78bfa' }} /> 2·Negativity</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> Bell Coherence</span>
                </div>
              </div>

              <div className="panel-card">
                <HiDPICanvas
                  height={245}
                  draw={drawTwoQubitFidelityChart}
                  deps={[twoHistory.length, twoLatest.t]}
                  ariaLabel="Bell state fidelity, purity, and entropy time series"
                />
                <div className="legend-row">
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#38bdf8' }} /> F(Φ⁺)</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> Purity Tr(ρ²)</span>
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#fb7185' }} /> S(ρ)/2</span>
                </div>
              </div>
            </div>
          </>
        )}

        <TheoryCard
          subtitle="Lindblad & Entanglement"
          equations={THEORY_EQUATIONS}
          notes={[
            'Entanglement Sudden Death (ESD): Under local thermal baths (n_th > 0) or asymmetric initial amplitudes (√0.2|00⟩ + √0.8|11⟩), Concurrence C(ρ) and Negativity N(ρ) hit zero in finite time while coherences only decay asymptotically.',
            'Both 2×2 and 4×4 solvers project onto the physical cone (Hermitian, positive semidefinite, Tr(ρ) = 1) after each RK4 step.',
          ]}
        />
      </div>
    </div>
  );
};
