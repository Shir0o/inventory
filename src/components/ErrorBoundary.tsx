import React, { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null
    };
  }

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, _errorInfo: ErrorInfo) {
    console.error('Uncaught UI error:', error?.name || 'Error');
  }

  public render() {
    const { children } = this.props;
    if (this.state.hasError) {
      const errorMessage = "An unexpected error occurred.";

      return (
        <div className="min-h-screen flex items-center justify-center bg-background p-4">
          <div className="ledger-card p-8 max-w-md w-full text-center">
            <div className="indicator-tertiary" />
            <h2 className="text-2xl font-headline font-bold text-primary mb-4">System Error</h2>
            <p className="text-on-surface-variant mb-6">{errorMessage}</p>
            <button 
              onClick={() => window.location.reload()}
              className="bg-primary text-white px-6 py-2 rounded-sharp font-bold"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return children;
  }
}
