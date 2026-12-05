import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Atom, BookMarked, Cpu, ExternalLink, Layers, Waves } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OpenQuantumModule } from './components/modules/OpenQuantumModule';
import { SpinQubitModule } from './components/modules/SpinQubitModule';
import { TopologyModule } from './components/modules/TopologyModule';
import { UltracoldGasModule } from './components/modules/UltracoldGasModule';
import { LabNotebookDrawer } from './components/ui/LabNotebookDrawer';
import {
  clearNotebookRuns,
  deleteNotebookRun,
  type LabModuleId,
  loadNotebookRuns,
  type NotebookRunSnapshot,
  saveNotebookRun,
} from './utils/notebook';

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

const SISTER_LABS = [
  {
    id: 'quantum',
    label: 'Quantum',
    url: 'https://subratsahu3.github.io/quantum-matter-lab/',
    active: true,
  },
  {
    id: 'astro',
    label: 'Astro',
    url: 'https://subratsahu3.github.io/astro-gravity-lab/',
    active: false,
  },
  {
    id: 'applied',
    label: 'Applied',
    url: 'https://subratsahu3.github.io/applied-physics-lab/',
    active: false,
  },
  {
    id: 'comp',
    label: 'Computational',
    url: 'https://subratsahu3.github.io/comp-physics-lab/',
    active: false,
  },
];

function isValidModuleId(val: string | null | undefined): val is LabModuleId {
  return val === 'lindblad' || val === 'spin' || val === 'topology' || val === 'gpe';
}

function readModuleFromLocation(): LabModuleId {
  if (typeof window === 'undefined') return 'lindblad';
  const params = new URLSearchParams(window.location.search);
  const q = params.get('module');
  if (isValidModuleId(q)) return q;

  const rawHash = window.location.hash.replace(/^#/, '');
  if (rawHash.startsWith('module=')) {
    const h = rawHash.slice('module='.length);
    if (isValidModuleId(h)) return h;
  } else if (isValidModuleId(rawHash)) {
    return rawHash;
  }
  return 'lindblad';
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<LabModuleId>(() => readModuleFromLocation());
  const [notebookRuns, setNotebookRuns] = useState<NotebookRunSnapshot[]>(() =>
    loadNotebookRuns()
  );
  const [isNotebookOpen, setIsNotebookOpen] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const activeMeta = LAB_TABS.find((t) => t.id === activeTab) ?? LAB_TABS[0];

  const selectModule = useCallback((nextTab: LabModuleId) => {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('module', nextTab);
      window.history.replaceState(null, '', url.toString());
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Ensure initial URL reflects active module for clean shareable deep links
    const url = new URL(window.location.href);
    if (url.searchParams.get('module') !== activeTab) {
      url.searchParams.set('module', activeTab);
      window.history.replaceState(null, '', url.toString());
    }
    const onPopOrHash = (): void => {
      setActiveTab(readModuleFromLocation());
    };
    window.addEventListener('popstate', onPopOrHash);
    window.addEventListener('hashchange', onPopOrHash);
    return () => {
      window.removeEventListener('popstate', onPopOrHash);
      window.removeEventListener('hashchange', onPopOrHash);
    };
  }, [activeTab]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const handleSaveSnapshot = useCallback(
    (draft: Omit<NotebookRunSnapshot, 'id' | 'timestamp'>) => {
      const updated = saveNotebookRun(draft);
      setNotebookRuns(updated);
      setToastMessage(`Saved "${draft.title}"`);
    },
    []
  );

  const handleDeleteRun = useCallback((id: string) => {
    setNotebookRuns(deleteNotebookRun(id));
  }, []);

  const handleClearRuns = useCallback(() => {
    setNotebookRuns(clearNotebookRuns());
  }, []);

  return (
    <div className="app-shell">
      <div className="suite-bar">
        <nav className="suite-links" aria-label="Physics Simulation Suite">
          <span className="suite-label">Physics Lab Suite:</span>
          {SISTER_LABS.map((lab) => (
            <a
              key={lab.id}
              href={lab.url}
              className={`suite-link ${lab.active ? 'active' : ''}`}
              target={lab.active ? undefined : '_blank'}
              rel={lab.active ? undefined : 'noopener noreferrer'}
              aria-current={lab.active ? 'page' : undefined}
            >
              <span>{lab.label}</span>
              {!lab.active && <ExternalLink size={10} />}
            </a>
          ))}
        </nav>

        <div className="suite-actions">
          {toastMessage && <span className="snapshot-toast">{toastMessage}</span>}
          <button
            type="button"
            className="notebook-trigger"
            onClick={() => setIsNotebookOpen(true)}
          >
            <BookMarked size={14} />
            <span>Lab Notebook</span>
            <span className="notebook-count-pill">{notebookRuns.length}</span>
          </button>
        </div>
      </div>

      <header className="app-header">
        <div className="brand-block">
          <div className="brand-icon" aria-hidden="true">
            <Atom size={21} />
          </div>
          <div>
            <h1 className="brand-title">Quantum &amp; Condensed Matter Lab v2</h1>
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
              onClick={() => selectModule(tab.id)}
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
          {activeTab === 'lindblad' && (
            <OpenQuantumModule onSaveSnapshot={handleSaveSnapshot} />
          )}
          {activeTab === 'spin' && (
            <SpinQubitModule onSaveSnapshot={handleSaveSnapshot} />
          )}
          {activeTab === 'topology' && (
            <TopologyModule onSaveSnapshot={handleSaveSnapshot} />
          )}
          {activeTab === 'gpe' && (
            <UltracoldGasModule onSaveSnapshot={handleSaveSnapshot} />
          )}
        </ErrorBoundary>
      </main>

      <footer className="app-footer">
        <span>Quantum &amp; Condensed Matter Lab v2 — React 19 + TypeScript + Vite 6</span>
        <span className="footer-suite-links">
          {SISTER_LABS.map((lab) => (
            <a
              key={lab.id}
              href={lab.url}
              target={lab.active ? undefined : '_blank'}
              rel={lab.active ? undefined : 'noopener noreferrer'}
            >
              {lab.label}
            </a>
          ))}
        </span>
        <span>Zero external runtime dependencies • High-DPI Canvas &amp; CSV/JSON/MD/PNG export</span>
      </footer>

      <LabNotebookDrawer
        isOpen={isNotebookOpen}
        onClose={() => setIsNotebookOpen(false)}
        runs={notebookRuns}
        onDeleteRun={handleDeleteRun}
        onClearAll={handleClearRuns}
      />
    </div>
  );
};

export default App;
