'use client';

import { AlertTriangle, RefreshCcw, WifiOff } from 'lucide-react';

import { cn } from '@/lib/utils';

interface ApiErrorProps {
  error: Error | null;
  onRetry?: () => void;
  compact?: boolean;
  title?: string;
  className?: string;
}

export function ApiError({ error, onRetry, compact, title, className }: ApiErrorProps) {
  if (!error) return null;

  const isNetworkError = /fetch|network|ECONNREFUSED/i.test(error.message);
  const Icon = isNetworkError ? WifiOff : AlertTriangle;
  const message = isNetworkError
    ? 'Unable to reach the server'
    : error.message || 'Something went wrong';

  if (compact) {
    return (
      <div role="alert" className={cn('flex items-center gap-2 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300', className)}>
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 wrap-anywhere">{title ? `${title}. ` : null}{message}</span>
        {onRetry && (
          <button type="button" onClick={onRetry} aria-label="Retry" className="ml-auto grid size-11 shrink-0 place-items-center rounded hover:bg-red-500/20">
            <RefreshCcw className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div role="alert" className={cn('glass-panel border-red-500/20 p-6 text-center', className)}>
      <Icon className="mx-auto h-8 w-8 text-red-600 dark:text-red-400" />
      {title && <p className="mt-3 font-semibold text-th-text">{title}</p>}
      <p className="mt-3 wrap-anywhere text-sm font-medium text-th-text-s">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="dune-button-muted mt-4">
          <RefreshCcw className="mr-2 h-4 w-4" />
          Retry
        </button>
      )}
    </div>
  );
}
