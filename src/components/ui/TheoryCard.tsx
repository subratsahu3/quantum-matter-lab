import React, { useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight } from 'lucide-react';

export interface TheoryEquation {
  label: string;
  formula: string;
  description?: string;
}

interface TheoryCardProps {
  title?: string;
  subtitle?: string;
  equations: TheoryEquation[];
  notes?: string[];
  defaultExpanded?: boolean;
}

export const TheoryCard: React.FC<TheoryCardProps> = ({
  title = 'Physics & Equations',
  subtitle,
  equations,
  notes = [],
  defaultExpanded = false,
}) => {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);

  return (
    <section className="panel-card theory-card">
      <button
        type="button"
        className="theory-toggle"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <span className="theory-toggle-left">
          <BookOpen size={15} className="theory-icon" />
          <span className="theory-title">{title}</span>
          {subtitle && <span className="panel-tag">{subtitle}</span>}
        </span>
        {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      </button>

      {expanded && (
        <div className="theory-body">
          <div className="theory-equations-grid">
            {equations.map((eq) => (
              <div key={eq.label} className="theory-eq-item">
                <div className="theory-eq-label">{eq.label}</div>
                <div className="theory-eq-formula">{eq.formula}</div>
                {eq.description && (
                  <p className="theory-eq-desc">{eq.description}</p>
                )}
              </div>
            ))}
          </div>
          {notes.length > 0 && (
            <ul className="theory-notes">
              {notes.map((n, idx) => (
                <li key={idx}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
