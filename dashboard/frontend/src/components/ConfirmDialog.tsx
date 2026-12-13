'use client';

import { AlertTriangle } from 'lucide-react';
import { type ReactNode } from 'react';

import { Modal } from '@/components/Modal';
import { cn } from '@/lib/utils';

export interface ConfirmDialogProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: 'danger' | 'default';
  children?: ReactNode;
}

export function ConfirmDialog({ open, onConfirm, onCancel, title, message, confirmLabel = 'Confirm', variant = 'default', children }: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <Modal
      testId="confirm-dialog"
      labelledBy="confirm-dialog-title"
      describedBy="confirm-dialog-message"
      onCancel={onCancel}
    >
      <div className="glass-panel w-full max-w-md wrap-anywhere p-panel sm:p-6">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'rounded-2xl p-3',
              variant === 'danger'
                ? 'bg-red-500/15 text-red-600 dark:text-red-300'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
            )}
          >
            <AlertTriangle aria-hidden="true" className="h-5 w-5" />
          </div>
          <h3 className="text-xl font-semibold text-th-text" id="confirm-dialog-title">
            {title}
          </h3>
        </div>
        <p className="mt-4 text-sm leading-relaxed text-th-text-m" id="confirm-dialog-message">{message}</p>
        {children ? <div className="mt-4">{children}</div> : null}
        <div className="mt-5 flex flex-wrap justify-end gap-2 max-sm:[&>button]:flex-auto">
          <button type="button" className="dune-button-muted" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={cn(
              variant === 'danger'
                ? 'flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-300 dune-focus'
                : 'dune-button',
            )}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}