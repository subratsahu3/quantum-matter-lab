# Quantum & Condensed Matter Lab

An interactive, 100% client-side numerical physics simulation workbench built with React 19, TypeScript, Vite 6, and HTML5 High-DPI Canvas. Designed to run reliably offline and on GitHub Pages with zero external runtime API dependencies.

Live target: `https://subratsahu3.github.io/quantum-matter-lab/`

## Interactive Modules

1. **Open Quantum Systems** (`src/physics/lindblad.ts`)
   - RK4 integrator for the 2-level Lindblad master equation with Hamiltonian $H = \frac{\Delta}{2}\sigma_z + \frac{\Omega}{2}\sigma_x$, amplitude damping $\gamma_1 = 1/T_1$, pure dephasing $\gamma_\phi = 1/(2T_\phi)$, and thermal excitation $\gamma_\uparrow = n_{\text{th}}\gamma_1$.
   - Trace preservation ($\mathrm{Tr}(\rho) = 1$) and Bloch-ball positivity enforcement.
   - Interactive 3D draggable Bloch sphere trajectory, decoherence envelope, populations, coherence $|\rho_{01}|$, purity $\mathrm{Tr}(\rho^2)$, and von Neumann entropy $S(\rho)$.

2. **Spin Qubits** (`src/physics/spinQubit.ts`)
   - ESR/NMR & semiconductor spin qubit simulator supporting Rabi oscillations, Ramsey interferometry ($\pi/2 - \tau - \pi/2$), Hahn Spin Echo ($\pi/2 - \tau/2 - \pi - \tau/2 - \pi/2$), and a custom pulse sequence builder.
   - Quasi-static inhomogeneous broadening ensemble averaging ($\sigma_\Delta$, $T_2^*$) demonstrating Ramsey decay vs. Hahn Spin Echo refocusing ($T_2$).
   - Live $P_{|1\rangle}(t)$ trace, pulse timing diagram, Ramsey vs. Hahn Echo delay sweep, and 2D Rabi-Detuning Chevron map.

3. **Topological Materials** (`src/physics/topology.ts`)
   - **1D SSH Chain**: Exact cyclic Jacobi symmetric eigensolver for dimerized hopping $(v, w)$, open vs. periodic boundary conditions, zero-energy edge states ($|v| < |w|$), real-space $|\psi(x)|^2$, and bulk $(d_x, d_y)$ winding loop ($\nu \in \{0, 1\}$).
   - **2D Qi-Wu-Zhang (QWZ) Chern Insulator**: $k$-space bulk band dispersion, Berry curvature $\Omega(k_x, k_y)$ heatmap, and exact gauge-invariant Fukui-Hatsugai-Suzuki plaquette Chern number ($C \in \{-1, 0, +1\}$).

4. **Ultracold Quantum Gases** (`src/physics/grossPitaevskii.ts`)
   - 1D Gross-Pitaevskii Equation (GPE) solver using Strang split-step Cooley-Tukey FFT ($N = 256$).
   - Harmonic oscillator, double-well Josephson junction, and optical lattice traps.
   - Imaginary-time BEC ground-state convergence with chemical potential $\mu$ and Thomas-Fermi overlay, plus real-time quench, dark/bright soliton, and matter-wave interference dynamics with phase $\arg(\psi)$ rainbow coloring.

## Development & Verification

```bash
npm install
npm test
npm run build
npm run dev
```

## Telemetry & Exports

Every module includes:
- Play / Pause / Step / Reset transport controls
- CSV and JSON numerical telemetry exports
- PNG canvas snapshot export
- React `ErrorBoundary` fault isolation and `NaN`/`Infinity` solver guards
