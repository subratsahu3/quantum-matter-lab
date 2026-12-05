/**
 * Client-side localStorage-backed Lab Notebook for snapshotting, comparing,
 * and exporting formatted Markdown Lab Reports across simulation modules.
 */

export type LabModuleId = 'lindblad' | 'spin' | 'topology' | 'gpe';

export interface NotebookRunSnapshot {
  id: string;
  timestamp: string;
  moduleId: LabModuleId;
  moduleName: string;
  title: string;
  parameters: Record<string, string | number | boolean>;
  kpis: Record<string, string | number>;
  notes?: string;
}

const STORAGE_KEY = 'qml_lab_notebook_v2';
const MAX_RUNS = 50;

function isValidRun(item: unknown): item is NotebookRunSnapshot {
  if (!item || typeof item !== 'object') return false;
  const obj = item as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    typeof obj.timestamp === 'string' &&
    typeof obj.moduleId === 'string' &&
    typeof obj.moduleName === 'string' &&
    typeof obj.title === 'string' &&
    typeof obj.parameters === 'object' &&
    obj.parameters !== null &&
    typeof obj.kpis === 'object' &&
    obj.kpis !== null
  );
}

export function loadNotebookRuns(): NotebookRunSnapshot[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidRun).slice(0, MAX_RUNS);
  } catch {
    return [];
  }
}

function persistRuns(runs: NotebookRunSnapshot[]): NotebookRunSnapshot[] {
  const trimmed = runs.slice(0, MAX_RUNS);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Ignore quota or private-browsing storage errors
  }
  return trimmed;
}

export function saveNotebookRun(
  draft: Omit<NotebookRunSnapshot, 'id' | 'timestamp'>
): NotebookRunSnapshot[] {
  const existing = loadNotebookRuns();
  const nextRun: NotebookRunSnapshot = {
    ...draft,
    id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
  };
  return persistRuns([nextRun, ...existing]);
}

export function deleteNotebookRun(id: string): NotebookRunSnapshot[] {
  const existing = loadNotebookRuns();
  return persistRuns(existing.filter((r) => r.id !== id));
}

export function clearNotebookRuns(): NotebookRunSnapshot[] {
  return persistRuns([]);
}

function formatRecordValue(val: string | number | boolean | undefined): string {
  if (val === undefined) return '—';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return String(val);
    return Math.abs(val) >= 1000 || (Math.abs(val) > 0 && Math.abs(val) < 1e-3)
      ? val.toExponential(3)
      : Number(val.toFixed(4)).toString();
  }
  return String(val);
}

/**
 * Format saved runs (and an optional comparison subset) into a clean Markdown Lab Report.
 */
export function formatMarkdownLabReport(
  runs: NotebookRunSnapshot[],
  comparedRuns: NotebookRunSnapshot[] = []
): string {
  const now = new Date().toISOString();
  const lines: string[] = [
    '# Quantum & Condensed Matter Lab — Simulation Report',
    '',
    `- **Generated**: ${now}`,
    `- **Total Snapshots**: ${runs.length}`,
    '',
  ];

  if (comparedRuns.length >= 2) {
    lines.push('## Side-by-Side Run Comparison', '');
    const allParamKeys = Array.from(
      new Set(comparedRuns.flatMap((r) => Object.keys(r.parameters)))
    );
    const allKpiKeys = Array.from(
      new Set(comparedRuns.flatMap((r) => Object.keys(r.kpis)))
    );

    const headerCols = ['Metric / Parameter', ...comparedRuns.map((r) => `${r.title} (${r.moduleId})`)];
    lines.push(`| ${headerCols.join(' | ')} |`);
    lines.push(`| ${headerCols.map(() => '---').join(' | ')} |`);

    for (const k of allParamKeys) {
      const cells = comparedRuns.map((r) => formatRecordValue(r.parameters[k]));
      lines.push(`| \`param: ${k}\` | ${cells.join(' | ')} |`);
    }
    for (const k of allKpiKeys) {
      const cells = comparedRuns.map((r) => formatRecordValue(r.kpis[k]));
      lines.push(`| **KPI: ${k}** | ${cells.join(' | ')} |`);
    }
    lines.push('');
  }

  lines.push('## Recorded Simulation Runs', '');
  if (runs.length === 0) {
    lines.push('_No snapshots recorded yet._', '');
    return lines.join('\n');
  }

  runs.forEach((run, index) => {
    lines.push(`### ${index + 1}. ${run.title} (${run.moduleName})`);
    lines.push(`- **Timestamp**: \`${run.timestamp}\``);
    lines.push(`- **Module**: \`${run.moduleId}\``);
    if (run.notes) {
      lines.push(`- **Notes**: ${run.notes}`);
    }
    lines.push('');
    lines.push('| Parameters | Value |');
    lines.push('| --- | --- |');
    for (const [k, v] of Object.entries(run.parameters)) {
      lines.push(`| ${k} | ${formatRecordValue(v)} |`);
    }
    lines.push('');
    lines.push('| KPIs | Value |');
    lines.push('| --- | --- |');
    for (const [k, v] of Object.entries(run.kpis)) {
      lines.push(`| ${k} | ${formatRecordValue(v)} |`);
    }
    lines.push('');
  });

  return lines.join('\n');
}
