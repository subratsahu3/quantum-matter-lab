import React, { useState } from 'react';
import { Activity, Atom, Cpu, Layers, Waves } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OpenQuantumModule } from './components/modules/OpenQuantumModule';
import { SpinQubitModule } from './components/modules/SpinQubitModule';
import { TopologyModule } from './components/modules/TopologyModule';
import { UltracoldGasModule } from './components/modules/UltracoldGasModule';

type LabModuleId = 'lindblad' | 'spin' | 'topology' | 'gpe';

interface LabTab {
  id: LabModuleId;
  title: string;
  shortTitle: string;
  icon: React.ReactNode;
}

const LAB_TABS: LabTab[] = [
  {
    id: 'lindblad',
    title: 'Open Quantum Systems',
    shortTitle: 'Open Quantum',
    icon: <Activity size={16} />,
  },
  {
    id: 'spin',
    title: 'Spin Qubits',
    shortTitle: 'Spin Qubits',
    icon: <Cpu size={16} />,
  },
  {
    id: 'topology',
    title: 'Topological Materials',
    shortTitle: 'Topology',
    icon: <Layers size={16} />,
  },
  {
    id: 'gpe',
    title: 'Ultracold Quantum Gases',
    shortTitle: 'Quantum Gases',
    icon: <Waves size={16} />,
  },
];

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<LabModuleId>('lindblad');
  const activeMeta = LAB_TABS.find((t) => t.id === activeTab) ?? LAB_TABS[0];

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-block">
          <div className="brand-icon" aria-hidden="true">
            <Atom size={21} />
          </div>
          <div>
            <h1 className="brand-title">Quantum &amp; Condensed Matter Lab</h1>
            <p className="brand-subtitle">
              Self-contained client-side numerical simulation suite • Offline-ready
            </p>
          </div>
        </div>

        <nav className="module-tabs" aria-label="Physics Simulation Modules">
          {LAB_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`module-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              aria-current={activeTab === tab.id ? 'page' : undefined}
            >
              {tab.icon}
              <span>{tab.title}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="app-main">
        <ErrorBoundary key={activeTab} moduleName={activeMeta.title}>
          {activeTab === 'lindblad' && <OpenQuantumModule />}
          {activeTab === 'spin' && <SpinQubitModule />}
          {activeTab === 'topology' && <TopologyModule />}
          {activeTab === 'gpe' && <UltracoldGasModule />}
        </ErrorBoundary>
      </main>

      <footer className="app-footer">
        <span>Quantum &amp; Condensed Matter Lab — React 19 + TypeScript + Vite 6</span>
        <span>Zero external runtime network dependencies • High-DPI Canvas &amp; CSV/JSON/PNG export</span>
      </footer>
    </div>
  );
};

export default App;
