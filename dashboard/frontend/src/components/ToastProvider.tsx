'use client';

import { AlertTriangle, CheckCircle, Info, X, XCircle } from 'lucide-react';
import { createContext, ReactNode, useCallback, useContext, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

type ToastVariant = 'success' | 'error' | 'info' | 'warning';

interface Toast {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  history: (Toast & { time: string })[];
  clear: () => void;
  toast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue>({ toast: () => {}, history: [], clear: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

const icons: Record<ToastVariant, typeof Info> = {
  success: CheckCircle,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
};

const styles: Record<ToastVariant, string> = {
  success: 'border-emerald-500/30 text-emerald-800 dark:text-emerald-300',
  error: 'border-red-500/30 text-red-800 dark:text-red-300',
  info: 'border-sky-500/30 text-sky-800 dark:text-sky-300',
  warning: 'border-amber-500/30 text-amber-800 dark:text-amber-300',
};

const TOAST_DURATION = 5000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<ToastContextValue["history"]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counterRef = useRef(0);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((message: string, variant: ToastVariant = 'info') => {
    const id = `toast-${++counterRef.current}`;
    const time = new Date().toLocaleTimeString();
    setHistory(list => [{ id, message, variant, time }, ...list].slice(0, 40));
    setToasts((prev) => [...prev, { id, message, variant }]);
    setTimeout(() => removeToast(id), variant === 'error' ? 12000 : TOAST_DURATION);
  }, [removeToast]);

  return (
    <ToastContext.Provider value={{ toast, history, clear: () => { setHistory([]); setToasts([]); } }}>
      {children}
      <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2 pointer-events-none">
        {toasts.map((t) => {
          const Icon = icons[t.variant];
          return (
            <div
              key={t.id}
              className={cn(
                'pointer-events-auto flex items-center gap-3 rounded-xl border bg-th-surface py-2 pl-4 pr-1 text-sm shadow-lg',
                styles[t.variant],
              )}
              role={t.variant === 'error' || t.variant === 'warning' ? 'alert' : 'status'}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.message}</span>
              <button
                type="button"
                onClick={() => removeToast(t.id)}
                className="dune-focus grid size-11 shrink-0 place-items-center rounded-lg hover:bg-th-surface-s"
                aria-label="Dismiss"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
