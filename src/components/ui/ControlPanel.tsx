import React from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  StepForward,
  Download,
  FileJson,
  FileText,
  BookmarkPlus,
  Image as ImageIcon,
} from 'lucide-react';

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  decimals?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}

export const SliderControl: React.FC<SliderControlProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  decimals = 2,
  onChange,
  disabled = false,
}) => {
  const displayVal = Number.isFinite(value)
    ? value === Infinity
      ? '∞'
      : value.toFixed(decimals)
    : '0';

  return (
    <label className="slider-control">
      <div className="slider-header">
        <span className="slider-label">{label}</span>
        <span className="slider-value">
          {displayVal}
          {unit ? ` ${unit}` : ''}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : min}
        disabled={disabled}
        onChange={(e) => {
          const parsed = Number.parseFloat(e.target.value);
          if (Number.isFinite(parsed)) {
            onChange(parsed);
          }
        }}
      />
    </label>
  );
};

interface TransportBarProps {
  isRunning?: boolean;
  onToggleRun?: () => void;
  onStep?: () => void;
  onReset: () => void;
  onSnapshot?: () => void;
  onExportCSV?: () => void;
  onExportJSON?: () => void;
  onExportMarkdown?: () => void;
  onExportPNG?: () => void;
  showPlayback?: boolean;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isRunning = false,
  onToggleRun,
  onStep,
  onReset,
  onSnapshot,
  onExportCSV,
  onExportJSON,
  onExportMarkdown,
  onExportPNG,
  showPlayback = true,
}) => {
  return (
    <div className="transport-bar">
      {showPlayback && (
        <div className="transport-group">
          {onToggleRun && (
            <button
              type="button"
              className={`btn ${isRunning ? 'btn-amber' : 'btn-primary'}`}
              onClick={onToggleRun}
            >
              {isRunning ? <Pause size={15} /> : <Play size={15} />}
              {isRunning ? 'Pause' : 'Play'}
            </button>
          )}
          {onStep && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onStep}
              disabled={isRunning}
              title="Advance one solver step"
            >
              <StepForward size={15} />
              Step
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onReset}
            title="Reset simulation"
          >
            <RotateCcw size={15} />
            Reset
          </button>
        </div>
      )}

      {!showPlayback && (
        <div className="transport-group">
          <button type="button" className="btn btn-secondary" onClick={onReset}>
            <RotateCcw size={15} />
            Reset Defaults
          </button>
        </div>
      )}

      <div className="transport-group">
        {onSnapshot && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onSnapshot}
            title="Save current parameters & KPIs to Lab Notebook"
          >
            <BookmarkPlus size={14} />
            Snapshot
          </button>
        )}
        {onExportCSV && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onExportCSV}
            title="Export telemetry as CSV"
          >
            <Download size={14} />
            CSV
          </button>
        )}
        {onExportJSON && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onExportJSON}
            title="Export telemetry as JSON"
          >
            <FileJson size={14} />
            JSON
          </button>
        )}
        {onExportMarkdown && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onExportMarkdown}
            title="Export formatted Markdown Lab Report"
          >
            <FileText size={14} />
            MD
          </button>
        )}
        {onExportPNG && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onExportPNG}
            title="Export primary canvas as PNG"
          >
            <ImageIcon size={14} />
            PNG
          </button>
        )}
      </div>
    </div>
  );
};

interface MetricTileProps {
  label: string;
  value: string;
  accent?: 'cyan' | 'emerald' | 'amber' | 'violet' | 'rose';
}

export const MetricTile: React.FC<MetricTileProps> = ({
  label,
  value,
  accent = 'cyan',
}) => (
  <div className={`metric-tile metric-${accent}`}>
    <span className="metric-label">{label}</span>
    <span className="metric-value">{value}</span>
  </div>
);
