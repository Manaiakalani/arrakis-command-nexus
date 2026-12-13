'use client';

import useSWR from 'swr';
import { apiClient } from '@/lib/api';
import { Bell, LoaderCircle, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Modal } from './Modal';
import { useToast } from './ToastProvider';

const links = ['Overview', 'Players', 'Characters', 'Maps', 'Backups', 'Audit'];

export function ActivityCenter({ stale, retry }: { stale: boolean; retry: () => void }) {
  const [open, setOpen] = useState(false);
  const [offline, setOffline] = useState(false);
  const [requests, setPending] = useState<string[]>([]);
  const { data: update, mutate } = useSWR('update-progress', () => apiClient.getTriggerStatus(), {
    refreshInterval: value => value?.status === 'running' ? 5000 : 60000,
    shouldRetryOnError: false,
  });
  const pending = update?.status === 'running' ? [...requests, 'updates'] : requests;
  const { history, clear } = useToast();
  useEffect(() => {
    const status = () => setOffline(!navigator.onLine);
    const track = (event: Event) => {
      const { area, start } = (event as CustomEvent).detail;
      if (area === 'updates' && !start) void mutate();
      setPending(list => start ? [...list, area] : list.filter((_, i) => i !== list.indexOf(area)));
    };
    const shortcuts = (e: KeyboardEvent) => {
      if (!e.altKey || !e.shiftKey || e.repeat || document.querySelector('dialog[open]')) return;
      if (e.code === 'KeyN') setOpen(true);
      else {
        const index = Number(e.code.replace('Digit', '')) - 1;
        if (!links[index]) return;
        document.getElementById('quick-' + index)?.click();
      }
      e.preventDefault();
    };
    status();
    window.addEventListener('online', status);
    window.addEventListener('offline', status);
    window.addEventListener('nexus-request', track);
    window.addEventListener('keydown', shortcuts);
    return () => {
      window.removeEventListener('online', status);
      window.removeEventListener('offline', status);
      window.removeEventListener('nexus-request', track);
      window.removeEventListener('keydown', shortcuts);
    };
  }, [mutate]);
  const shortcuts = links.map((name, i) => <Link key={name} id={'quick-' + i} className="dune-button-muted gap-2" onClick={() => setOpen(false)} href={i ? '/' + name.toLowerCase() : '/'}>{name}<kbd>{i + 1}</kbd></Link>);
  const Icon = pending.length ? LoaderCircle : Bell;
  return <>
    <button type="button" aria-label="Notifications and shortcuts" onClick={() => setOpen(true)} className="dune-button-muted relative size-11 shrink-0 p-0">
      <Icon aria-hidden className={pending.length ? 'size-4 motion-safe:animate-spin' : 'size-4'} />
      {(history.length > 0 || offline || stale) && <span className="absolute right-1 top-1 size-2 rounded-full bg-th-accent" />}
    </button>
    <span role="status" className="sr-only">{pending.length ? 'Pending requests ' + pending.join(', ') : ''}</span>
    {!open && <div hidden>{shortcuts}</div>}
    {open && <Modal labelledBy="notifications" onCancel={() => setOpen(false)}>
      <div className="w-[min(30rem,calc(100vw-2rem))] space-y-4 p-panel text-sm">
        <div className="flex items-center justify-between"><h2 className="text-lg font-semibold" id="notifications">Notifications</h2>
          <button className="dune-button-muted" aria-label="Close notifications" onClick={() => setOpen(false)}><X className="size-4" /></button></div>
        {(offline || stale) && <p role="alert">Data may be stale. {offline ? 'Offline. Waiting for connection…' : <button className="min-h-11 underline" onClick={retry}>Retry refresh</button>}</p>}
        {pending.length > 0 && <p role="status">In progress · {pending.join(', ')}</p>}
        <p>Quick links · Alt + Shift + number</p>
        <nav className="flex flex-wrap gap-2">{shortcuts}</nav>
        <p className="text-th-text-m">Use Ctrl or ⌘ + K to find a task. Alt + Shift + N opens notifications.</p>
        {history.length ? <><button className="min-h-11 underline" onClick={clear}>Clear notifications</button>
          <ol>{history.map(item => <li className="border-t border-th-border-m py-3 wrap-anywhere" key={item.id}><span className="text-th-text-m">{item.time} · {item.variant}</span><p>{item.message}</p></li>)}</ol></> : <p>No notifications this session.</p>}
      </div>
    </Modal>}
  </>;
}
