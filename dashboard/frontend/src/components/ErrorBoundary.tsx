'use client';

import { usePathname } from 'next/navigation';
import { RecoveryPanel } from '@/components/RecoveryPanel';
import { Component, ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error?: Error;
}

// A failed route must not trap navigation to the next blade.
export function ErrorBoundary(props: Props) {
  const pathname = usePathname();
  return <RouteBoundary key={pathname} {...props} />;
}

class RouteBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('[ErrorBoundary]', error, info.componentStack);
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return this.props.fallback;

      return <RecoveryPanel retry={() => this.setState({ hasError: false, error: undefined })} />;
    }

    return this.props.children;
  }
}
