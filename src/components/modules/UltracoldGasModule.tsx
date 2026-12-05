import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeGPEDiagnostics,
  computeThomasFermiProfile,
  createInitialGPEState,
  DEFAULT_GPE_PARAMS,
  type GPEDiagnostics,
  type GPEMode,
  type GPEParams,
  type GPERealTimeScenario,
  type GPEState,
  type GPETrapType,
  stepGPE,
} from '../../physics/grossPitaevskii';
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

const MAX_ENERGY_HIST = 320;

interface UltracoldGasModuleProps {
  onSaveSnapshot?: (snapshot: Omit<NotebookRunSnapshot, 'id' | 'timestamp'>) => void;
}

const THEORY_EQUATIONS = [
  {
    label: '1D Gross-Pitaevskii Equation (GPE)',
    formula: 'i ∂_t ψ = (-½ ∂_x² + V(x) + g|ψ|²)ψ   (ℏ = m = 1)',
    description: 'Mean-field nonlinear Schrödinger equation solved via unitary Strang split-step Cooley-Tukey FFT.',
  },
  {
    label: 'Bogoliubov Sound Speed & Healing Length',
    formula: 'c_s = √(g n₀ / ℏm),   ξ = ℏ / √(2 m g n₀)',
    description: 'Phonon speed of sound and characteristic length scale over which the condensate heals from a boundary or soliton notch (g > 0).',
  },
  {
    label: 'Thomas-Fermi Limit & Imaginary-Time μ(k)',
    formula: 'n_TF(x) = max(0, (μ_TF - V(x)) / g),   τ = i t',
    description: 'Wick rotation t → -iτ projects onto the ground state; chemical potential μ(k) converges monotonically toward μ_TF at large g.',
  },
  {
    label: 'Matter-Wave Interference & Solitons',
    formula: 'Dark: ψ ∝ tanh(x/ξ) (g>0)  •  Bright: ψ ∝ sech(x/w) (g<0)',
    description: 'Coherent double-slit release produces spatial phase gradients and Young-type density interference fringes.',
  },
];

export const UltracoldGasModule: React.FC<UltracoldGasModuleProps> = ({ onSaveSnapshot }) => {
  const [params, setParams] = useState<GPEParams>(DEFAULT_GPE_PARAMS);
  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [showThomasFermi, setShowThomasFermi] = useState<boolean>(true);

  const stateRef = useRef<GPEState>(createInitialGPEState(DEFAULT_GPE_PARAMS));
  const historyRef = useRef<GPEDiagnostics[]>([
    computeGPEDiagnostics(stateRef.current, DEFAULT_GPE_PARAMS),
  ]);
  const [, setTick] = useState<number>(0);

  const primaryCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const resetSimulation = useCallback(
    (nextParams: GPEParams = params) => {
      const init = createInitialGPEState(nextParams);
      stateRef.current = init;
      historyRef.current = [computeGPEDiagnostics(init, nextParams)];
      setTick((v) => v + 1);
    },
    [params]
  );

  const advanceSteps = useCallback(
    (stepsCount: number) => {
      let st = stateRef.current;
      const hist = historyRef.current;
      for (let i = 0; i < stepsCount; i++) {
        st = stepGPE(st, params);
      }
      stateRef.current = st;
      hist.push(computeGPEDiagnostics(st, params));
      if (hist.length > MAX_ENERGY_HIST) {
        hist.splice(0, hist.length - MAX_ENERGY_HIST);
      }
      setTick((v) => v + 1);
    },
    [params]
  );

  useEffect(() => {
    if (!isRunning) return;
    let rafId = 0;
    let frameCount = 0;
    const loop = (): void => {
      frameCount += 1;
      if (frameCount % 2 === 0) {
        advanceSteps(3);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [isRunning, advanceSteps]);

  const currentState = stateRef.current;
  const history = historyRef.current;
  const latest = history[history.length - 1];

  const thomasFermi = useMemo(() => {
    if (params.mode !== 'imaginaryTime' || !showThomasFermi) return null;
    return computeThomasFermiProfile(
      currentState.potential,
      currentState.dx,
      params.interactionG
    );
  }, [params.mode, params.interactionG, showThomasFermi, currentState.potential, currentState.dx]);

  const drawWavefunctionCanvas = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      const m = { top: 26, right: 20, bottom: 34, left: 52 };
      const plotW = Math.max(40, width - m.left - m.right);
      const plotH = Math.max(40, height - m.top - m.bottom);

      ctx.fillStyle = '#080d1a';
      ctx.fillRect(0, 0, width, height);

      const { re, im, x, potential } = currentState;
      const n = x.length;
      const xMin = x[0];
      const xMax = x[n - 1] + currentState.dx;

      let maxDens = 0.25;
      for (let i = 0; i < n; i++) {
        const d = re[i] * re[i] + im[i] * im[i];
        if (d > maxDens) maxDens = d;
      }
      if (thomasFermi) {
        for (let i = 0; i < n; i++) {
          if (thomasFermi.density[i] > maxDens) maxDens = thomasFermi.density[i];
        }
      }
      maxDens *= 1.18;

      const toPxX = (xv: number): number => m.left + ((xv - xMin) / (xMax - xMin)) * plotW;
      const toPxY = (dv: number): number => m.top + (1 - dv / maxDens) * plotH;
      const basePxY = m.top + plotH;

      // Gridlines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const gx = m.left + (i / 4) * plotW;
        const gy = m.top + (i / 4) * plotH;
        ctx.beginPath();
        ctx.moveTo(gx, m.top);
        ctx.lineTo(gx, m.top + plotH);
        ctx.moveTo(m.left, gy);
        ctx.lineTo(m.left + plotW, gy);
        ctx.stroke();
      }

      // Phase-colored density fill |psi(x)|^2 with arg(psi) hue
      const colW = Math.max(1.5, plotW / n + 0.6);
      for (let i = 0; i < n; i++) {
        const d = re[i] * re[i] + im[i] * im[i];
        if (d < 1e-6) continue;
        const phase = Math.atan2(im[i], re[i]); // [-pi, pi]
        const hue = ((phase + Math.PI) / (2 * Math.PI)) * 360;
        const px = toPxX(x[i]);
        const py = toPxY(d);
        ctx.fillStyle = `hsla(${hue.toFixed(0)}, 86%, 56%, 0.62)`;
        ctx.fillRect(px, py, colW, basePxY - py);
      }

      // Scaled trap potential V(x) overlay (clipped inside plot area)
      ctx.save();
      ctx.beginPath();
      ctx.rect(m.left, m.top, plotW, plotH);
      ctx.clip();

      const vScale = Math.max(8, params.barrierOrDepth * 1.8, 10);
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const px = toPxX(x[i]);
        const vNorm = Math.min(1.05, potential[i] / vScale);
        const py = basePxY - vNorm * plotH * 0.85;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.52)';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);

      // Density outline |psi(x)|^2
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const d = re[i] * re[i] + im[i] * im[i];
        const px = toPxX(x[i]);
        const py = toPxY(d);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Thomas-Fermi overlay
      if (thomasFermi) {
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const px = toPxX(x[i]);
          const py = toPxY(thomasFermi.density[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = '#fbbf24';
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.strokeRect(m.left, m.top, plotW, plotH);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11.5px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `BEC Density |ψ(x, t)|² & Phase arg(ψ) • ${
          params.mode === 'imaginaryTime' ? 'Imaginary-Time Ground State' : `Real-Time: ${params.scenario}`
        }`,
        m.left,
        6
      );

      ctx.fillStyle = '#94a3b8';
      ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(maxDens.toFixed(2), m.left - 6, m.top + 6);
      ctx.fillText((maxDens * 0.5).toFixed(2), m.left - 6, m.top + plotH * 0.5);
      ctx.fillText('0.00', m.left - 6, basePxY);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(xMin.toFixed(0), m.left, basePxY + 5);
      ctx.fillText('0', m.left + plotW * 0.5, basePxY + 5);
      ctx.fillText(xMax.toFixed(0), m.left + plotW, basePxY + 5);
      ctx.fillText('Position x', m.left + plotW * 0.5, basePxY + 18);
    },
    [currentState, thomasFermi, params.mode, params.scenario, params.barrierOrDepth]
  );

  const drawEnergyHistory = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      drawLinePlot(
        ctx,
        width,
        height,
        [
          {
            label: 'Total E',
            color: '#38bdf8',
            data: history.map((d) => ({ x: d.t, y: d.totalEnergy })),
          },
          {
            label: 'Chemical Pot. μ',
            color: '#fbbf24',
            data: history.map((d) => ({ x: d.t, y: d.chemicalPotential })),
          },
          {
            label: 'Kinetic E_K',
            color: '#34d399',
            data: history.map((d) => ({ x: d.t, y: d.kineticEnergy })),
            dashed: true,
          },
          {
            label: 'Interaction E_int',
            color: '#a78bfa',
            data: history.map((d) => ({ x: d.t, y: d.interactionEnergy })),
            dashed: true,
          },
        ],
        {
          title: 'Energy Components & Chemical Potential μ',
          xLabel: params.mode === 'imaginaryTime' ? 'Imaginary Time τ' : 'Time t',
          yLabel: 'Energy',
        }
      );
    },
    [history, params.mode]
  );

  const drawNormOrConvergenceHistory = useCallback(
    (ctx: CanvasRenderingContext2D, width: number, height: number) => {
      if (params.mode === 'imaginaryTime') {
        const series = [
          {
            label: 'μ(k)',
            color: '#fbbf24',
            data: history.map((d) => ({ x: d.stepCount, y: d.chemicalPotential })),
            lineWidth: 2.3,
          },
          {
            label: 'Total E(k)',
            color: '#38bdf8',
            data: history.map((d) => ({ x: d.stepCount, y: d.totalEnergy })),
            lineWidth: 1.8,
          },
        ];
        if (thomasFermi) {
          series.push({
            label: 'μ_TF',
            color: '#34d399',
            data: history.map((d) => ({ x: d.stepCount, y: thomasFermi.muTF })),
            lineWidth: 1.5,
          });
        }
        drawLinePlot(ctx, width, height, series, {
          title: 'Imaginary-Time μ(k) Convergence vs Iteration k',
          xLabel: 'Iteration Step k',
          yLabel: 'Chemical Pot. μ / E',
        });
      } else {
        drawLinePlot(
          ctx,
          width,
          height,
          [
            {
              label: 'Norm ∫|ψ|²dx',
              color: '#34d399',
              data: history.map((d) => ({ x: d.t, y: d.norm })),
            },
            {
              label: 'RMS Width √⟨x²⟩',
              color: '#fb7185',
              data: history.map((d) => ({ x: d.t, y: d.rmsWidth })),
            },
          ],
          {
            title: 'Wavefunction Norm & Cloud RMS Width',
            xLabel: 'Time t',
            yLabel: 'Norm / Width',
          }
        );
      }
    },
    [history, params.mode, thomasFermi]
  );

  const updateAndReset = (patch: Partial<GPEParams>): void => {
    const next = { ...params, ...patch };
    setParams(next);
    resetSimulation(next);
  };

  const applyPreset = (
    preset: 'groundTF' | 'doubleWellJosephson' | 'darkSoliton' | 'brightSoliton' | 'interference' | 'doubleSlit'
  ): void => {
    if (preset === 'groundTF') {
      updateAndReset({
        mode: 'imaginaryTime',
        trapType: 'harmonic',
        interactionG: 18,
        omega: 1.0,
        dt: 0.015,
      });
    } else if (preset === 'doubleWellJosephson') {
      updateAndReset({
        mode: 'imaginaryTime',
        trapType: 'doubleWell',
        interactionG: 10,
        omega: 0.9,
        barrierOrDepth: 5.5,
        widthOrKL: 0.85,
        dt: 0.015,
      });
    } else if (preset === 'darkSoliton') {
      updateAndReset({
        mode: 'realTime',
        scenario: 'darkSoliton',
        trapType: 'harmonic',
        interactionG: 18,
        omega: 0.65,
        dt: 0.012,
      });
    } else if (preset === 'brightSoliton') {
      updateAndReset({
        mode: 'realTime',
        scenario: 'brightSoliton',
        trapType: 'harmonic',
        interactionG: -4.5,
        omega: 0.25,
        dt: 0.012,
      });
    } else if (preset === 'doubleSlit') {
      updateAndReset({
        mode: 'realTime',
        scenario: 'doubleSlit',
        trapType: 'harmonic',
        interactionG: 4.0,
        omega: 0.5,
        dt: 0.012,
      });
    } else {
      updateAndReset({
        mode: 'realTime',
        scenario: 'interference',
        trapType: 'doubleWell',
        interactionG: 6.0,
        omega: 0.6,
        dt: 0.012,
      });
    }
    setIsRunning(true);
  };

  return (
    <div className="module-layout">
      <aside className="panel-card">
        <div className="panel-heading">
          <h2>GPE Quantum Gas</h2>
          <span className="panel-tag">FFT N={params.gridSize}</span>
        </div>

        <div className="controls-stack">
          <div className="field-group">
            <span className="field-label">Solver Mode</span>
            <div className="segmented-group">
              {(
                [
                  { id: 'imaginaryTime', label: 'Imaginary-Time' },
                  { id: 'realTime', label: 'Real-Time' },
                ] as Array<{ id: GPEMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`segmented-btn ${params.mode === m.id ? 'active' : ''}`}
                  onClick={() => updateAndReset({ mode: m.id })}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Trapping Potential V(x)</span>
            <select
              className="select-input"
              value={params.trapType}
              onChange={(e) => updateAndReset({ trapType: e.target.value as GPETrapType })}
            >
              <option value="harmonic">Harmonic Oscillator ½ω²x²</option>
              <option value="doubleWell">Double-Well Josephson Junction</option>
              <option value="opticalLattice">Optical Lattice V₀ sin²(k_L x)</option>
            </select>
          </div>

          {params.mode === 'realTime' && (
            <div className="field-group">
              <span className="field-label">Real-Time Dynamics Scenario</span>
              <select
                className="select-input"
                value={params.scenario}
                onChange={(e) => updateAndReset({ scenario: e.target.value as GPERealTimeScenario })}
              >
                <option value="quench">Dipole / Trap Quench</option>
                <option value="darkSoliton">Dark Soliton (Repulsive)</option>
                <option value="brightSoliton">Bright Soliton (Attractive)</option>
                <option value="interference">Double-Well Matter-Wave Interference</option>
                <option value="doubleSlit">Double-Slit Matter-Wave Diffraction</option>
              </select>
            </div>
          )}

          <div className="field-group">
            <span className="field-label">Experiments &amp; Presets</span>
            <div className="preset-row">
              <button type="button" className="preset-chip" onClick={() => applyPreset('groundTF')}>
                TF Ground State
              </button>
              <button type="button" className="preset-chip" onClick={() => applyPreset('doubleWellJosephson')}>
                Double-Well BEC
              </button>
              <button type="button" className="preset-chip" onClick={() => applyPreset('darkSoliton')}>
                Dark Soliton
              </button>
              <button type="button" className="preset-chip" onClick={() => applyPreset('brightSoliton')}>
                Bright Soliton
              </button>
              <button type="button" className="preset-chip" onClick={() => applyPreset('doubleSlit')}>
                Double-Slit Matter Wave
              </button>
              <button type="button" className="preset-chip" onClick={() => applyPreset('interference')}>
                BEC Interference
              </button>
            </div>
          </div>

          <SliderControl
            label="Interaction g"
            value={params.interactionG}
            min={-10}
            max={35}
            step={0.5}
            onChange={(v) => setParams((p) => ({ ...p, interactionG: v }))}
          />
          <SliderControl
            label="Trap Frequency ω"
            value={params.omega}
            min={0.15}
            max={2.5}
            step={0.05}
            onChange={(v) => {
              const next = { ...params, omega: v };
              setParams(next);
              resetSimulation(next);
            }}
          />
          {params.trapType !== 'harmonic' && (
            <>
              <SliderControl
                label={params.trapType === 'doubleWell' ? 'Barrier Height V_b' : 'Lattice Depth V₀'}
                value={params.barrierOrDepth}
                min={0}
                max={15}
                step={0.25}
                onChange={(v) => {
                  const next = { ...params, barrierOrDepth: v };
                  setParams(next);
                  resetSimulation(next);
                }}
              />
              <SliderControl
                label={params.trapType === 'doubleWell' ? 'Barrier Width w_b' : 'Lattice k_L'}
                value={params.widthOrKL}
                min={0.3}
                max={4.0}
                step={0.05}
                onChange={(v) => {
                  const next = { ...params, widthOrKL: v };
                  setParams(next);
                  resetSimulation(next);
                }}
              />
            </>
          )}
          <SliderControl
            label="Time Step dt"
            value={params.dt}
            min={0.002}
            max={0.03}
            step={0.002}
            decimals={3}
            onChange={(v) => setParams((p) => ({ ...p, dt: v }))}
          />

          {params.mode === 'imaginaryTime' && (
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={showThomasFermi}
                onChange={(e) => setShowThomasFermi(e.target.checked)}
              />
              Show Thomas-Fermi analytical overlay
            </label>
          )}

          <div className="formula-box">
            i ∂_t ψ = (-½ ∂_x² + V(x) + g|ψ|²)ψ
            <br />
            Strang split-step Cooley-Tukey FFT (N = {params.gridSize}). Rainbow fill encodes
            quantum phase arg(ψ) ∈ [-π, π].
          </div>
        </div>
      </aside>

      <div className="workspace-col">
        <TransportBar
          isRunning={isRunning}
          onToggleRun={() => setIsRunning((r) => !r)}
          onStep={() => advanceSteps(1)}
          onReset={() => resetSimulation()}
          onSnapshot={
            onSaveSnapshot
              ? () =>
                  onSaveSnapshot({
                    moduleId: 'gpe',
                    moduleName: 'Ultracold Quantum Gases',
                    title:
                      params.mode === 'imaginaryTime'
                        ? `GPE Ground (${params.trapType}, g=${params.interactionG})`
                        : `GPE ${params.scenario} (g=${params.interactionG})`,
                    parameters: {
                      mode: params.mode,
                      trapType: params.trapType,
                      scenario: params.scenario,
                      interactionG: params.interactionG,
                      omega: params.omega,
                    },
                    kpis: {
                      chemicalPotential: latest.chemicalPotential,
                      totalEnergy: latest.totalEnergy,
                      soundSpeed: latest.soundSpeed,
                      healingLength:
                        latest.healingLength === Infinity ? 'Inf' : latest.healingLength,
                      rmsWidth: latest.rmsWidth,
                    },
                  })
              : undefined
          }
          onExportCSV={() => {
            const rows: Array<Array<string | number>> = [];
            for (let i = 0; i < currentState.x.length; i++) {
              const dens =
                currentState.re[i] * currentState.re[i] +
                currentState.im[i] * currentState.im[i];
              const phase = Math.atan2(currentState.im[i], currentState.re[i]);
              rows.push([
                currentState.x[i].toFixed(5),
                dens.toFixed(6),
                phase.toFixed(6),
                currentState.potential[i].toFixed(6),
              ]);
            }
            exportCSVTelemetry('gpe-wavefunction.csv', ['x', 'density', 'phase_rad', 'V_x'], rows);
          }}
          onExportJSON={() =>
            exportJSONTelemetry('gpe-telemetry.json', {
              module: 'Ultracold Quantum Gases (1D GPE)',
              params,
              latest,
              history,
            })
          }
          onExportMarkdown={() => {
            const snap: NotebookRunSnapshot = {
              id: 'current',
              timestamp: new Date().toISOString(),
              moduleId: 'gpe',
              moduleName: 'Ultracold Quantum Gases',
              title:
                params.mode === 'imaginaryTime'
                  ? `GPE Ground (${params.trapType})`
                  : `GPE ${params.scenario}`,
              parameters: { ...params },
              kpis: {
                chemicalPotential: latest.chemicalPotential,
                totalEnergy: latest.totalEnergy,
                soundSpeed: latest.soundSpeed,
                healingLength: latest.healingLength === Infinity ? 'Inf' : latest.healingLength,
                norm: latest.norm,
              },
            };
            exportMarkdownReport('gpe-report.md', formatMarkdownLabReport([snap]));
          }}
          onExportPNG={() => exportCanvasPNG(primaryCanvasRef.current, 'gpe-condensate.png')}
        />

        <div className="metrics-grid">
          <MetricTile label={params.mode === 'imaginaryTime' ? 'Imag. Time τ' : 'Time t'} value={latest.t.toFixed(2)} accent="cyan" />
          <MetricTile label="Chem. Pot. μ" value={latest.chemicalPotential.toFixed(4)} accent="amber" />
          <MetricTile
            label="Sound Speed c_s"
            value={params.interactionG > 0 ? latest.soundSpeed.toFixed(3) : 'N/A (g≤0)'}
            accent="emerald"
          />
          <MetricTile
            label="Healing Length ξ"
            value={
              params.interactionG > 0 && Number.isFinite(latest.healingLength)
                ? latest.healingLength.toFixed(3)
                : '∞ (g≤0)'
            }
            accent="violet"
          />
          <MetricTile label="Total Energy" value={latest.totalEnergy.toFixed(4)} accent="cyan" />
          <MetricTile label="Norm ∫|ψ|²dx" value={latest.norm.toFixed(5)} accent="rose" />
        </div>

        <div className="panel-card">
          <HiDPICanvas
            canvasRef={primaryCanvasRef}
            height={320}
            draw={drawWavefunctionCanvas}
            deps={[currentState, thomasFermi, params]}
            ariaLabel="1D GPE wavefunction density and phase visualization"
          />
          <div className="legend-row">
            <span className="legend-item"><span className="legend-dot" style={{ background: '#f8fafc' }} /> |ψ(x, t)|² Density (rainbow fill = arg(ψ))</span>
            <span className="legend-item"><span className="legend-dot" style={{ background: '#94a3b8' }} /> Trap V(x) (scaled)</span>
            {thomasFermi && (
              <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> Thomas-Fermi n_TF (μ_TF={thomasFermi.muTF.toFixed(2)})</span>
            )}
          </div>
        </div>

        <div className="charts-grid-2">
          <div className="panel-card">
            <HiDPICanvas
              height={235}
              draw={drawEnergyHistory}
              deps={[history.length, latest.t]}
              ariaLabel="GPE energy components time series"
            />
            <div className="legend-row">
              <span className="legend-item"><span className="legend-dot" style={{ background: '#38bdf8' }} /> Total E</span>
              <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> μ</span>
              <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> Kinetic</span>
              <span className="legend-item"><span className="legend-dot" style={{ background: '#a78bfa' }} /> Interaction</span>
            </div>
          </div>

          <div className="panel-card">
            <HiDPICanvas
              height={235}
              draw={drawNormOrConvergenceHistory}
              deps={[history.length, latest.t, params.mode, thomasFermi]}
              ariaLabel={
                params.mode === 'imaginaryTime'
                  ? 'Imaginary-time chemical potential convergence plot'
                  : 'GPE norm conservation and cloud RMS width'
              }
            />
            {params.mode === 'imaginaryTime' ? (
              <div className="legend-row">
                <span className="legend-item"><span className="legend-dot" style={{ background: '#fbbf24' }} /> μ(k)</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#38bdf8' }} /> Total E(k)</span>
                {thomasFermi && (
                  <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> μ_TF</span>
                )}
              </div>
            ) : (
              <div className="legend-row">
                <span className="legend-item"><span className="legend-dot" style={{ background: '#34d399' }} /> Norm ∫|ψ|²dx</span>
                <span className="legend-item"><span className="legend-dot" style={{ background: '#fb7185' }} /> RMS Width</span>
              </div>
            )}
          </div>
        </div>

        <TheoryCard
          subtitle="Gross-Pitaevskii & Bogoliubov"
          equations={THEORY_EQUATIONS}
          notes={[
            'Bogoliubov sound speed c_s = √(g n₀) and healing length ξ = 1/√(2 g n₀) are evaluated live at the condensate peak density n₀ = max|ψ|² in natural units (ℏ = m = 1).',
            'Select "Double-Slit Matter Wave" to watch two coherent Gaussian apertures diffract and interfere in real time.',
          ]}
        />
      </div>
    </div>
  );
};
