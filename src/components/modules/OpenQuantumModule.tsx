import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeLindbladDiagnostics,
  createInitialDensityMatrix,
  DEFAULT_LINDBLAD_PARAMS,
  type DensityMatrix2x2,
  type InitialStatePreset,
  type LindbladDiagnostics,
  type LindbladParams,
  stepLindbladRK4,
} from '../../physics/lindblad';
import { HiDPICanvas } from '../ui/HiDPICanvas';
import { MetricTile, SliderControl, TransportBar } from '../ui/ControlPanel';
import { drawLinePlot } from '../../utils/canvasPlot';
import { exportCanvasPNG, exportCSVTelemetry, exportJSONTelemetry } from '../../utils/exportUtils';

const MAX_HISTORY = 450;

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
  // Standard physics Z-up -> screen coordinates with yaw around Z and pitch tilt
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x1 = x * cosY - y * sinY;
  const y1 = x * sinY + y * cosY;

  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const y2 = y1 * cosP - z * sinP;
  const z2 = y1 * sinP + z * cosP;

  // Perspective factor
  const persp = 3.6 / (3.6 - y2 * 0.45);
  return {
    sx: cx + x1 * radius * persp,
    sy: cy - z2 * radius * persp,
    depth: y2,
  };
}

export const OpenQuantumModule: React.FC = () => {
  const [params, setParams] = useState<LindbladParams>(DEFAULT_LINDBLAD_PARAMS);
  const [initialPreset, setInitialPreset] = useState<InitialStatePreset>('plusX');
  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [camera, setCamera] = useState<CameraAngles>({ yaw: 0.65, pitch: 0.35 });

  const stateRef = useRef<DensityMatrix2x2>(createInitialDensityMatrix('plusX'));
  const timeRef = useRef<number>(0);
  const historyRef = useRef<LindbladDiagnostics[]>([
    computeLindbladDiagnostics(stateRef.current, 0),
  ]);
  const [, setTick] = useState<number>(0);

  const blochCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const resetSimulation = useCallback(
    (preset: InitialStatePreset = initialPreset) => {
      const init = createInitialDensityMatrix(preset);
      stateRef.current = init;
      timeRef.current = 0;
      historyRef.current = [computeLindbladDiagnostics(init, 0)];
      setTick((v) => v + 1);
    },
    [initialPreset]
  );

  const advanceSteps = useCallback(
    (stepsCount: number) => {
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
      setTick((v) => v + 1);
    },
    [params]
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

  const drawBlochSphere = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.52;
      const radius = Math.min(width, height) * 0.35;
      const { yaw, pitch } = camera;

      // Pure-state sphere silhouette & subtle radial shading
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

      // Decoherence envelope sphere (radius = |r(t)|)
      const rMag = Math.hypot(latest.blochX, latest.blochY, latest.blochZ);
      if (rMag < 0.985 && rMag > 0.03) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * rMag, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Latitude / longitude wireframe rings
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

      // Axes X, Y, Z and state labels |0>, |1>, |+>, |+i>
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

      // Bloch vector trajectory trail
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

      // Current Bloch vector arrow r(t)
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

  const handleExportCSV = (): void => {
    exportCSVTelemetry(
      'lindblad-telemetry.csv',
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
  };

  const handleExportJSON = (): void => {
    exportJSONTelemetry('lindblad-telemetry.json', {
      module: 'Open Quantum Systems (Lindblad)',
      params,
      initialPreset,
      latest,
      history,
    });
  };

  const applyPreset = (name: 'rabi' | 't1Decay' | 'dephasing' | 'thermal'): void => {
    if (name === 'rabi') {
      setParams({ detuning: 0, rabiFreq: 3.2, t1: 120, tPhi: 120, nThermal: 0, dt: 0.025 });
      setInitialPreset('ground');
      resetSimulation('ground');
    } else if (name === 't1Decay') {
      setParams({ detuning: 0, rabiFreq: 0, t1: 4.5, tPhi: 120, nThermal: 0, dt: 0.025 });
      setInitialPreset('excited');
      resetSimulation('excited');
    } else if (name === 'dephasing') {
      setParams({ detuning: 1.4, rabiFreq: 0, t1: 120, tPhi: 3.5, nThermal: 0, dt: 0.025 });
      setInitialPreset('plusX');
      resetSimulation('plusX');
    } else {
      setParams({ detuning: 0.4, rabiFreq: 2.2, t1: 5.0, tPhi: 6.0, nThermal: 0.35, dt: 0.025 });
      setInitialPreset('excited');
      resetSimulation('excited');
    }
    setIsRunning(true);
  };

  return (
    <div className="module-layout">
      <aside className="panel-card">
        <div className="panel-heading">
          <h2>Lindblad Controls</h2>
          <span className="panel-tag">RK4</span>
        </div>

        <div className="controls-stack">
          <div className="field-group">
            <span className="field-label">Initial State ρ(0)</span>
            <select
              className="select-input"
              value={initialPreset}
              onChange={(e) => {
                const val = e.target.value as InitialStatePreset;
                setInitialPreset(val);
                resetSimulation(val);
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

          <div className="formula-box">
            dρ/dt = -i[H, ρ] + Σ γ_k (L_k ρ L_k† - ½&#123;L_k† L_k, ρ&#125;)
            <br />
            H = (Δ/2)σ_z + (Ω/2)σ_x • γ₁=1/T₁ • γ_φ=1/(2T_φ) • γ_↑=n_th γ₁
          </div>
        </div>
      </aside>

      <div className="workspace-col">
        <TransportBar
          isRunning={isRunning}
          onToggleRun={() => setIsRunning((r) => !r)}
          onStep={() => advanceSteps(1)}
          onReset={() => resetSimulation()}
          onExportCSV={handleExportCSV}
          onExportJSON={handleExportJSON}
          onExportPNG={() => exportCanvasPNG(blochCanvasRef.current, 'bloch-sphere.png')}
        />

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
            canvasRef={blochCanvasRef}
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
      </div>
    </div>
  );
};
