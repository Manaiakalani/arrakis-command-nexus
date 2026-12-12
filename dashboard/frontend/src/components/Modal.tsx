'use client';

import { type ReactNode, useLayoutEffect, useRef } from 'react';

interface ModalProps {
  labelledBy: string;
  describedBy?: string;
  onCancel: () => void;
  children: ReactNode;
  testId?: string;
}

// Mount only while open. The browser manages focus, background inertness
// and restoration to the opener when the dialog closes.
export function Modal({ labelledBy, describedBy, onCancel, children, testId }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={ref}
      data-testid={testId}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-fit max-w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-2xl bg-th-bg text-th-text backdrop:bg-th-bg/80 backdrop:backdrop-blur-sm"
    >
      {children}
    </dialog>
  );
}
