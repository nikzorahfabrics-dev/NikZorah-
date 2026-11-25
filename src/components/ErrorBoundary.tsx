import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected application error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-white dark:bg-[#0F1419] px-6 py-12">
          <div className="max-w-lg w-full border border-[#E5E7EB] dark:border-[#26313E] bg-white dark:bg-[#161D24] p-8 rounded-2xl shadow-sm">
            <h2 className="font-display text-2xl font-semibold text-[#1E242B] dark:text-[#F1F5F9] mb-3">
              Something went wrong
            </h2>
            <p className="text-sm text-[#64748B] dark:text-[#94A3B8] mb-6 leading-relaxed">
              We encountered an interruption while loading this view. Please refresh or return to the storefront.
            </p>
            <div className="flex items-center gap-3">
              <button
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 text-sm font-medium bg-[#F06A28] text-white rounded-lg hover:bg-[#D9581A] transition-colors"
              >
                Reload Page
              </button>
              <button
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.href = '/';
                }}
                className="px-5 py-2.5 text-sm font-medium border border-[#E5E7EB] dark:border-[#26313E] rounded-lg hover:bg-[#F8F9FB] dark:hover:bg-[#1A222B] transition-colors"
              >
                Return Home
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
