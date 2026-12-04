import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  moduleName?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error);
    return { hasError: true, errorMessage: message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('Quantum Lab ErrorBoundary caught error:', error, info);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="error-fallback" role="alert">
          <div className="error-fallback-card">
            <AlertTriangle size={28} className="error-icon" />
            <h2>Simulation Fault Recovered</h2>
            <p className="error-subtitle">
              {this.props.moduleName
                ? `The ${this.props.moduleName} module encountered an unexpected error.`
                : 'A rendering or numerical fault occurred.'}
            </p>
            <pre className="error-detail">{this.state.errorMessage}</pre>
            <button type="button" className="btn btn-primary" onClick={this.handleReset}>
              <RotateCcw size={16} />
              Reset Module State
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
