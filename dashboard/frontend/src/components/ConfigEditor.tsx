'use client';

import { useAccess } from '@/components/RoleAccess';

import { AlertTriangle, FileText, Info, RotateCcw, Save } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useNavigationGuard } from '@/hooks/useNavigationGuard';
import type { ConfigFile, ConfigField } from '@/lib/types';
import { cn } from '@/lib/utils';

interface ConfigEditorProps {
  files: ConfigFile[];
  onSave: (filename: string, data: Record<string, string | number | boolean>) => Promise<void> | void;
  onAcceptDrift?: (filename: string) => Promise<void> | void;
}

function fieldKey(field: ConfigField) {
  return `${field.section}.${field.key}`;
}

/** Friendly section names for INI section headers */
const SECTION_LABELS: Record<string, string> = {
  '/Script/Seabass.SBGameMode': 'Game Mode',
  '/Script/Seabass.SBGameState': 'Game State & Ports',
  '/Script/Engine.Engine': 'Engine Core',
  '/Script/OnlineSubsystemUtils.IpNetDriver': 'Network Driver',
  'Battlegroup': 'Battlegroup',
  'InstancingModes': 'Map Instancing Modes',
  'Server': 'Server Defaults',
  'Survival_1': 'Hagga Basin (Survival)',
  'DeepDesert_1': 'Deep Desert',
  'Overmap': 'Overmap (Hub)',
  'AuthenticationConfiguration': 'Authentication',
  'ServerAuthenticationSecrets': 'Auth Secrets',
  'Gateway': 'Gateway',
};

function friendlySection(raw: string): string {
  return SECTION_LABELS[raw] || raw.replace(/[/_]/g, ' ').replace(/\bScript\b/gi, '').replace(/\s+/g, ' ').trim();
}

function draftsFromFiles(files: ConfigFile[]) {
  return files.reduce<Record<string, Record<string, string | number | boolean>>>((accumulator, file) => {
    accumulator[file.filename] = file.fields.reduce<Record<string, string | number | boolean>>((fieldAccumulator, field) => {
      fieldAccumulator[fieldKey(field)] = field.value;
      return fieldAccumulator;
    }, {});
    return accumulator;
  }, {});
}

export function ConfigEditor({ files, onSave, onAcceptDrift }: ConfigEditorProps) {
  const { edit } = useAccess();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(files[0]?.filename ?? '');
  const [drafts, setDrafts] = useState<Record<string, Record<string, string | number | boolean>>>(() => draftsFromFiles(files));
  const [prevFiles, setPrevFiles] = useState(files);
  const [saving, setSaving] = useState(false);

  if (files !== prevFiles) {
    setPrevFiles(files);
    // Saving one file refreshes all files. Carry forward only local edits
    // whose source values have not changed, never deleted or stale keys.
    const previous = draftsFromFiles(prevFiles);
    const next = draftsFromFiles(files);
    for (const [name, fields] of Object.entries(next)) {
      for (const [key, value] of Object.entries(fields)) {
        const draft = drafts[name]?.[key];
        if (draft !== undefined && previous[name]?.[key] === value) fields[key] = draft;
      }
    }
    setDrafts(next);
  }
  if (files.length > 0 && !files.some((file) => file.filename === selected)) {
    setSelected(files[0].filename);
  }

  const activeFile = useMemo(() => files.find((file) => file.filename === selected) ?? files[0], [files, selected]);

  const sections = useMemo(() => {
    if (!activeFile) {
      return [] as Array<[string, ConfigField[]]>;
    }

    return Object.entries(
      activeFile.fields.reduce<Record<string, ConfigField[]>>((accumulator, field) => {
        if (![field.label, field.key, field.section].join(" ").toLowerCase().includes(query.trim().toLowerCase())) return accumulator;
        if (!accumulator[field.section]) {
          accumulator[field.section] = [];
        }
        accumulator[field.section].push(field);
        return accumulator;
      }, {}),
    );
  }, [activeFile, query]);

  const changesByFile = useMemo(() => Object.fromEntries(files.map(file => [
    file.filename,
    file.fields.filter(field => String(drafts[file.filename]?.[fieldKey(field)]) !== String(field.value)).length,
  ])), [files, drafts]);
  const globalDirtyCount = Object.values(changesByFile).reduce((total, count) => total + count, 0);
  const activeChanges = changesByFile[selected] ?? 0;

  const [confirmOpen, setConfirmOpen] = useState(false);

  // Warn on navigation when there are unsaved changes (any file)
  useNavigationGuard(globalDirtyCount > 0, `You have ${globalDirtyCount} unsaved change(s) across config files. Leave without saving?`);

  const updateField = (field: ConfigField, value: string | number | boolean) => {
    if (!activeFile) {
      return;
    }

    setDrafts((current) => ({
      ...current,
      [activeFile.filename]: {
        ...current[activeFile.filename],
        [fieldKey(field)]: value,
      },
    }));
  };

  const isFieldModified = (field: ConfigField): boolean => {
    if (!activeFile) return false;
    const draft = drafts[activeFile.filename]?.[fieldKey(field)];
    return draft !== undefined && String(draft) !== String(field.value);
  };

  const renderField = (field: ConfigField) => {
    if (!activeFile) {
      return null;
    }

    const value = drafts[activeFile.filename]?.[fieldKey(field)] ?? field.value;
    const inputId = `config-${encodeURIComponent(fieldKey(field))}`;
    const modified = isFieldModified(field);
    const defaultHint = field.defaultValue != null ? `Default: ${field.defaultValue}` : undefined;

    if (field.type === 'boolean') {
      return (
        <div className={cn(
          'rounded-2xl border bg-th-surface-s/60 px-4 py-3 transition-colors',
          modified ? 'border-amber-500/40 bg-amber-500/5' : 'border-th-border/70',
        )}>
          <label className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="font-medium text-th-text">
                {field.label}
                {modified ? <span className="ml-2 text-xs text-th-accent">modified</span> : null}
              </p>
              {field.description ? <p className="mt-1 text-sm text-th-text-m">{field.description}</p> : null}
              {defaultHint ? <p className="mt-1 text-xs text-th-text-m">{defaultHint}</p> : null}
            </div>
            <div className={cn(
                'relative inline-flex has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-th-accent has-[:focus-visible]:ring-offset-2 h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors cursor-pointer',
                Boolean(value) ? 'bg-amber-500' : 'bg-slate-500',
              )}
            >
              <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={(event) => updateField(field, event.target.checked)}
                className="sr-only"
              />
              <span className={cn(
                'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform',
                Boolean(value) ? 'translate-x-5' : 'translate-x-0',
              )} />
            </div>
          </label>
        </div>
      );
    }

    if (field.type === 'select') {
      const options = field.options ?? [];
      const currentStr = String(value);
      const hasCurrentValue = options.some((o) => o.value === currentStr);
      return (
        <div className={cn(
          'rounded-2xl border bg-th-surface-s/60 px-4 py-3 transition-colors',
          modified ? 'border-amber-500/40 bg-amber-500/5' : 'border-th-border/70',
        )}>
          <label htmlFor={inputId} className="mb-2 block text-sm font-medium text-th-text">
            {field.label}
            {modified ? <span className="ml-2 text-xs text-th-accent">modified</span> : null}
          </label>
          <select id={inputId} className="dune-input" value={currentStr} onChange={(event) => updateField(field, event.target.value)}>
            {!hasCurrentValue ? (
              <option value={currentStr}>{currentStr} (custom)</option>
            ) : null}
            {options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          {field.description ? <p className="mt-2 text-sm text-th-text-m">{field.description}</p> : null}
          {defaultHint ? <p className="mt-1 text-xs text-th-text-m">{defaultHint}</p> : null}
        </div>
      );
    }

    return (
      <div className={cn(
        'rounded-2xl border bg-th-surface-s/60 px-4 py-3 transition-colors',
        modified ? 'border-amber-500/40 bg-amber-500/5' : 'border-th-border/70',
      )}>
        <label htmlFor={inputId} className="mb-2 block text-sm font-medium text-th-text">
          {field.label}
          {modified ? <span className="ml-2 text-xs text-th-accent">modified</span> : null}
        </label>
        <input
          id={inputId}
          className="dune-input"
          type={field.type === 'number' ? 'number' : 'text'}
          value={String(value)}
          placeholder={field.placeholder}
          onChange={(event) => updateField(field, field.type === 'number' ? Number(event.target.value) : event.target.value)}
        />
        {field.description ? <p className="mt-2 text-sm text-th-text-m">{field.description}</p> : null}
        {defaultHint ? <p className="mt-1 text-xs text-th-text-m">{defaultHint}</p> : null}
      </div>
    );
  };

  const handleSave = async () => {
    if (!activeFile) {
      return;
    }

    setConfirmOpen(true);
  };

  const handleConfirmedSave = useCallback(async () => {
    if (!activeFile) return;
    setConfirmOpen(false);
    setSaving(true);
    try {
      await onSave(activeFile.filename, drafts[activeFile.filename] ?? {});
    } finally {
      setSaving(false);
    }
  }, [activeFile, drafts, onSave]);

  const handleAcceptDrift = async () => {
    if (!activeFile || !onAcceptDrift) {
      return;
    }

    await onAcceptDrift(activeFile.filename);
  };

  return (
    <div className="glass-panel overflow-hidden">
      {/* File tabs */}
      <div className="border-b border-th-border-m/80 p-panel">
        <div className="flex flex-wrap gap-2">
          {files.map((file) => {
            const drifted = file.drift?.drifted;
            return (
              <button
                key={file.filename}
                aria-pressed={selected === file.filename}
                type="button"
                onClick={() => { setSelected(file.filename); setQuery(''); }}
                className={cn(
                  'inline-flex min-h-11 min-w-0 flex-col items-start justify-center gap-0.5 rounded-xl border px-3 py-2 max-sm:grow sm:px-4 text-left transition-[color,background-color,border-color]',
                  selected === file.filename
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                    : 'border-th-border bg-th-surface-s/70 text-th-text-m hover:text-th-text-s',
                  drifted && selected !== file.filename && 'border-amber-500/30 bg-amber-500/5',
                )}
              >
                <span className="flex flex-wrap items-center gap-2 text-sm font-medium wrap-anywhere">
                  <FileText className="h-3.5 w-3.5" />
                  {file.title || file.filename}
                  {changesByFile[file.filename] > 0 && <span className="text-xs">{changesByFile[file.filename]} unsaved</span>}
                  {drifted ? (
                    <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                      Drifted
                    </span>
                  ) : null}
                </span>
                {file.subtitle ? (
                  <span className="text-[11px] text-th-text-m">{file.subtitle}</span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* File description */}
        {activeFile?.description ? (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-th-border/60 bg-th-surface-s/40 px-4 py-3 text-sm text-th-text-m">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-th-text-m" />
            <span>{activeFile.description}</span>
          </div>
        ) : null}

        {/* Drift warning */}
        {activeFile?.drift?.drifted ? (
          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-800 dark:text-amber-300" />
              <div>
                <p className="font-medium text-amber-800 dark:text-amber-100">This file has been modified since the last accepted baseline</p>
                <p className="mt-1 text-xs text-amber-800/70 dark:text-amber-100/70">
                  Baseline: {activeFile.drift.baselineHash || 'none'} &rarr; Current: {activeFile.drift.currentHash || 'unknown'}
                </p>
              </div>
            </div>
            {onAcceptDrift ? (
              <button
                type="button"
                disabled={!edit} onClick={() => void handleAcceptDrift()}
                className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-800 dark:text-amber-100 transition hover:bg-amber-500/20"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Accept as new baseline
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Settings */}
      <div className="space-y-section p-panel">
        <input type="search" className="dune-input max-w-md" aria-label="Find a setting in this file" placeholder="Search settings across files" value={query} onChange={e => setQuery(e.target.value)} />
        {query.trim() && <div className="flex flex-wrap gap-2">{files.filter(file => file !== activeFile && file.fields.some(field => [field.label, field.key, field.section].join(' ').toLowerCase().includes(query.trim().toLowerCase()))).map(file =>
          <button key={file.filename} className="dune-button-muted" onClick={() => setSelected(file.filename)}>Matches in {file.filename}</button>)}</div>}
        <p className="text-sm text-th-text-m">Changes require a service restart. Use the server default when unsure.</p>
        {!sections.length && <p role="status">{query ? 'No matching settings.' : 'No settings available in this file.'}</p>}
        {sections.map(([section, fields]) => (
          <div key={section} className="rounded-3xl border border-th-border-m/80 bg-th-bg-s/40 p-panel">
            <div className="mb-5">
              <p className="section-title">Section</p>
              <h3 className="mt-1 text-lg font-semibold text-th-text">{friendlySection(section)}</h3>
              <p className="mt-1 text-xs font-mono text-th-text-m">[{section}]</p>
            </div>
            <fieldset disabled={!edit} className="grid min-w-0 gap-4 lg:grid-cols-2">
              {fields.map((field) => (
                <div key={fieldKey(field)} className={cn(field.type === 'textarea' && 'lg:col-span-2')}>
                  {renderField(field)}
                  {field.defaultValue != null && <button className="mt-1 min-h-9 text-sm text-th-accent underline" type="button" onClick={() => updateField(field, field.type === 'boolean' ? ['true', 'yes', '1', 'on'].includes(String(field.defaultValue).toLowerCase()) : field.type === 'number' ? Number(field.defaultValue) : field.defaultValue!)}>Restore default for {field.label}</button>}
                </div>
              ))}
            </fieldset>
          </div>
        ))}
      </div>

      {/* Save bar */}
      <div className="border-t border-th-border-m/80 p-panel flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => void handleSave()} disabled={!edit || saving || !activeChanges} className="dune-button">
          <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving…' : 'Save configuration'}
        </button>
        {globalDirtyCount > 0 ? (
          <span className="text-sm text-amber-800 dark:text-amber-300">
            {globalDirtyCount} unsaved change{globalDirtyCount === 1 ? '' : 's'} across all files
          </span>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Save Configuration"
        message={`Save changes to ${activeFile?.filename ?? 'config'}? A service restart is needed for changes to take effect.`}
        confirmLabel="Save"
        onConfirm={() => void handleConfirmedSave()}
        onCancel={() => setConfirmOpen(false)}
      >
        {activeFile?.fields.filter(isFieldModified).map(field => <p className="wrap-anywhere text-sm" key={fieldKey(field)}>
          {field.label} · {/password|secret|token|key/i.test(field.key) ? 'Value changed' : String(field.value) + ' → ' + String(drafts[activeFile.filename][fieldKey(field)])}
        </p>)}
      </ConfirmDialog>
    </div>
  );
}
