import React, { useMemo, useState } from 'react';
import { BookMarked, CheckSquare, FileText, GitCompare, Square, Trash2, X } from 'lucide-react';
import {
  formatMarkdownLabReport,
  type NotebookRunSnapshot,
} from '../../utils/notebook';
import { exportMarkdownReport } from '../../utils/exportUtils';

interface LabNotebookDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  runs: NotebookRunSnapshot[];
  onDeleteRun: (id: string) => void;
  onClearAll: () => void;
}

function formatVal(val: string | number | boolean | undefined): string {
  if (val === undefined) return '—';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return String(val);
    return Math.abs(val) >= 1000 || (Math.abs(val) > 0 && Math.abs(val) < 1e-3)
      ? val.toExponential(2)
      : Number(val.toFixed(4)).toString();
  }
  return String(val);
}

export const LabNotebookDrawer: React.FC<LabNotebookDrawerProps> = ({
  isOpen,
  onClose,
  runs,
  onDeleteRun,
  onClearAll,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const comparedRuns = useMemo(
    () => runs.filter((r) => selectedIds.includes(r.id)),
    [runs, selectedIds]
  );

  const toggleSelect = (id: string): void => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev.slice(-3), id]
    );
  };

  const allParamKeys = useMemo(
    () => Array.from(new Set(comparedRuns.flatMap((r) => Object.keys(r.parameters)))),
    [comparedRuns]
  );

  const allKpiKeys = useMemo(
    () => Array.from(new Set(comparedRuns.flatMap((r) => Object.keys(r.kpis)))),
    [comparedRuns]
  );

  if (!isOpen) return null;

  const handleExportMarkdown = (): void => {
    const md = formatMarkdownLabReport(runs, comparedRuns);
    exportMarkdownReport('quantum-matter-lab-report.md', md);
  };

  return (
    <div className="notebook-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="notebook-drawer"
        role="dialog"
        aria-label="Lab Notebook Drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="notebook-header">
          <div className="notebook-title-row">
            <BookMarked size={18} className="theory-icon" />
            <div>
              <h2>Lab Notebook</h2>
              <p className="brand-subtitle">
                {runs.length} saved run{runs.length === 1 ? '' : 's'} • localStorage offline
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close notebook">
            <X size={16} />
          </button>
        </div>

        <div className="notebook-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExportMarkdown}
            disabled={runs.length === 0}
          >
            <FileText size={14} />
            Export Markdown Report (.md)
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setSelectedIds([]);
              onClearAll();
            }}
            disabled={runs.length === 0}
          >
            <Trash2 size={14} />
            Clear All
          </button>
        </div>

        {comparedRuns.length >= 2 && (
          <div className="notebook-compare-card">
            <div className="panel-heading" style={{ marginBottom: '0.5rem' }}>
              <h3>
                <GitCompare size={14} style={{ verticalAlign: 'middle', marginRight: '0.35rem' }} />
                Run Comparison ({comparedRuns.length})
              </h3>
              <button
                type="button"
                className="preset-chip"
                onClick={() => setSelectedIds([])}
              >
                Clear Selection
              </button>
            </div>
            <div className="compare-table-wrap">
              <table className="compare-table">
                <thead>
                  <tr>
                    <th>Field</th>
                    {comparedRuns.map((r) => (
                      <th key={r.id}>{r.title}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {allKpiKeys.map((k) => (
                    <tr key={`kpi-${k}`} className="compare-kpi-row">
                      <td>{k}</td>
                      {comparedRuns.map((r) => (
                        <td key={r.id}>{formatVal(r.kpis[k])}</td>
                      ))}
                    </tr>
                  ))}
                  {allParamKeys.map((k) => (
                    <tr key={`param-${k}`}>
                      <td className="compare-param-key">{k}</td>
                      {comparedRuns.map((r) => (
                        <td key={r.id}>{formatVal(r.parameters[k])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="notebook-list">
          {runs.length === 0 ? (
            <div className="notebook-empty">
              <p>No simulation snapshots saved yet.</p>
              <p className="brand-subtitle">
                Click <strong>Snapshot</strong> in any module&apos;s transport bar to save parameters and KPIs here, compare runs, or export a Markdown lab report.
              </p>
            </div>
          ) : (
            runs.map((run) => {
              const isSelected = selectedIds.includes(run.id);
              return (
                <div
                  key={run.id}
                  className={`notebook-run-card ${isSelected ? 'selected' : ''}`}
                >
                  <div className="notebook-run-top">
                    <button
                      type="button"
                      className="notebook-check-btn"
                      onClick={() => toggleSelect(run.id)}
                      title="Select run to compare (select 2 to 4 runs)"
                    >
                      {isSelected ? <CheckSquare size={15} /> : <Square size={15} />}
                      <span className="notebook-run-title">{run.title}</span>
                    </button>
                    <div className="notebook-run-meta">
                      <span className="panel-tag">{run.moduleId}</span>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '0.2rem 0.35rem', borderRadius: '5px' }}
                        onClick={() => {
                          setSelectedIds((prev) => prev.filter((x) => x !== run.id));
                          onDeleteRun(run.id);
                        }}
                        aria-label={`Delete ${run.title}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                  <div className="notebook-run-time">
                    {new Date(run.timestamp).toLocaleString()}
                  </div>
                  <div className="notebook-kv-grid">
                    {Object.entries(run.kpis).slice(0, 4).map(([k, v]) => (
                      <div key={k} className="notebook-kv">
                        <span>{k}</span>
                        <strong>{formatVal(v)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
