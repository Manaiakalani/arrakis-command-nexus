'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';

type View = { scale: number; offsetX: number; offsetY: number };
const home: View = { scale: 1, offsetX: 0, offsetY: 0 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function useMapZoom() {
  const [state, setState] = useState(home);
  const pending = useRef(home);
  const frame = useRef(0);
  const container = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  // Accumulate pointer deltas immediately but commit at most once per frame.
  const schedule = useCallback((view: View) => {
    const el = container.current;
    if (!el) return;
    pending.current = {
      scale: view.scale,
      offsetX: clamp(view.offsetX, el.clientWidth * (1 - view.scale), 0),
      offsetY: clamp(view.offsetY, el.clientHeight * (1 - view.scale), 0),
    };
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      setState(pending.current);
    });
  }, []);

  const zoom = useCallback((factor: number, pointer?: WheelEvent) => {
    const rect = container.current?.getBoundingClientRect();
    if (!rect) return;
    const prev = pending.current;
    const scale = clamp(prev.scale * factor, 1, 8);
    if (scale === prev.scale) return;
    const x = pointer ? pointer.clientX - rect.left : rect.width / 2;
    const y = pointer ? pointer.clientY - rect.top : rect.height / 2;
    schedule({ scale, offsetX: x - (x - prev.offsetX) * scale / prev.scale,
      offsetY: y - (y - prev.offsetY) * scale / prev.scale });
  }, [schedule]);

  const attach = useCallback((el: HTMLDivElement | null) => {
    container.current = el;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || (event.deltaY > 0 && pending.current.scale === 1)) return;
      event.preventDefault();
      zoom(event.deltaY < 0 ? 1.15 : 0.85, event);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    const resize = new ResizeObserver(() => {
      if (pending.current.scale > 1) schedule(pending.current);
    });
    resize.observe(el);
    return () => {
      el.removeEventListener('wheel', wheel);
      resize.disconnect();
      drag.current = null;
      container.current = null;
    };
  }, [schedule, zoom]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const containerProps = {
    ref: attach,
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      if (!e.isPrimary || e.button !== 0 || state.scale <= 1 ||
          (e.target instanceof Element && e.target.closest('button, a, input'))) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const start = drag.current;
      if (!start || start.id !== e.pointerId) return;
      const prev = pending.current;
      schedule({ ...prev, offsetX: prev.offsetX + e.clientX - start.x, offsetY: prev.offsetY + e.clientY - start.y });
      start.x = e.clientX;
      start.y = e.clientY;
    },
    onLostPointerCapture() { drag.current = null; },
    style: { cursor: state.scale > 1 ? 'grab' : 'default', touchAction: state.scale > 1 ? 'pinch-zoom' : 'auto' },
  };
  return {
    scale: state.scale,
    containerProps,
    transformStyle: {
      transform: `translate(${state.offsetX}px, ${state.offsetY}px) scale(${state.scale})`,
      transformOrigin: '0 0',
    },
    resetZoom: () => schedule(home),
    zoomIn: () => zoom(1.3),
    zoomOut: () => zoom(1 / 1.3),
  };
}
