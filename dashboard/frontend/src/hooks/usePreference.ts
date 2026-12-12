'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

export function usePreference<T extends string | string[] | boolean>(key: string, initial: T, param?: string) {
  const hydrated = useSyncExternalStore(subscribe, client, server);
  const [value, setValue] = useState<T>(() => {
    if (typeof window === 'undefined') return initial;
    const override = param && new URLSearchParams(location.search).get(param);
    if (override) return override as T;
    try {
      const parsed = JSON.parse(localStorage.getItem('nexus.' + key) ?? 'null');
      if (Array.isArray(initial)) return Array.isArray(parsed) && parsed.every(item => typeof item === 'string') ? parsed as T : initial;
      if (typeof parsed === typeof initial) return parsed;
    } catch { /* Private browsing may block storage. */ }
    return initial;
  });
  useEffect(() => {
    try { localStorage.setItem('nexus.' + key, JSON.stringify(value)); } catch { /* memory only */ }
  }, [key, value]);
  return [hydrated ? value : initial, setValue] as const;
}
