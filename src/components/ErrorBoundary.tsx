import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Dastaan M+ ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      const isRate = /rate exceeded|rate limit|too many requests|429/i.test(this.state.message);
      return (
        <div className="min-h-screen bg-[#071426] text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#0A1930] border border-white/15 p-6 space-y-4">
            <h2 className="text-xl font-display font-semibold text-white">
              {isRate ? 'Temporarily Busy' : 'Something went wrong'}
            </h2>
            <p className="text-sm text-[#8295AD] leading-relaxed">
              {isRate
                ? 'The server received too many requests at once. Please wait a few seconds and tap Try Again.'
                : 'We encountered an unexpected error while loading this screen.'}
            </p>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                }}
                className="flex-1 py-2.5 px-4 rounded-full dm-pill-cta font-semibold text-sm transition-colors cursor-pointer"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.href = '/';
                }}
                className="flex-1 py-2.5 px-4 rounded-full border border-white/15 bg-white/5 text-white hover:bg-white/10 font-semibold text-sm transition-colors cursor-pointer"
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
