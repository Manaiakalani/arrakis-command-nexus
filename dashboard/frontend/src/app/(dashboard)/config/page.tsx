'use client';

import { PageTitle } from '@/components/Workspace';
import { CheckCircle2, FileText, SlidersHorizontal } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useMemo } from 'react';

import { ApiError } from '@/components/ApiError';
import { Skeleton } from '@/components/Skeleton';
import { useToast } from '@/components/ToastProvider';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';

const ConfigEditor = dynamic(
  () => import('@/components/ConfigEditor').then((mod) => mod.ConfigEditor),
  {
    loading: () => (
      <div className="glass-panel overflow-hidden">
        <div className="border-b border-th-border-m/80 p-panel space-y-4">
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-32 rounded-full" />
            ))}
          </div>
        </div>
        <div className="space-y-section p-panel">
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="rounded-xl border border-th-border-m/80 bg-th-bg-s/40 p-panel space-y-5">
              <div className="space-y-2">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-7 w-32" />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {Array.from({ length: 4 }).map((__, fieldIndex) => (
                  <div key={fieldIndex} className="space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-11 w-full rounded-xl" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="border-t border-th-border-m/80 p-panel">
          <Skeleton className="h-11 w-44 rounded-xl" />
        </div>
      </div>
    ),
    ssr: false,
  },
);

const configFiles = ['UserGame.ini', 'UserEngine.ini', 'director.ini', 'gateway.ini'];

export default function ConfigPage() {
  const { toast } = useToast();
  const configs = useApiSWR('api/config/all', () => Promise.all(configFiles.map((file) => apiClient.getConfig(file))), { initialData: [] });
  const driftStatus = useApiSWR('api/config/drift', () => apiClient.getConfigDrift(), { initialData: { files: {} } });

  const driftedCount = useMemo(
    () => Object.values(driftStatus.data?.files ?? {}).filter((file) => file.drifted).length,
    [driftStatus.data],
  );

  const refreshConfigs = useCallback(async () => {
    await Promise.all([configs.refetch(), driftStatus.refetch()]);
  }, [configs, driftStatus]);

  const handleSave = useCallback(async (filename: string, data: Record<string, string | number | boolean>) => {
    try {
      await apiClient.updateConfig(filename, data);
      await refreshConfigs();
      toast(`${filename} saved successfully.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save config.';
      toast(`Failed to save config: ${message}`, 'error');
    }
  }, [refreshConfigs, toast]);

  const handleAcceptDrift = useCallback(async (filename: string) => {
    try {
      await apiClient.acceptConfigDrift(filename);
      await refreshConfigs();
      toast(`${filename} drift accepted.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to accept drift.';
      toast(`Failed to accept config drift: ${message}`, 'error');
    }
  }, [refreshConfigs, toast]);

  const isLoading = configs.loading || driftStatus.loading;

  if (configs.error && !configs.data?.length) {
    return <ApiError title="Couldn’t load configuration files" error={configs.error} onRetry={configs.refetch} />;
  }

  if (isLoading) {
    return <ConfigPageSkeleton />;
  }

  const totalSettings = (configs.data ?? []).reduce((sum, f) => sum + f.fields.length, 0);

  return (
    <div className="space-y-section">
      <ApiError title="Couldn’t load configuration files" error={configs.error} onRetry={configs.refetch} />
      <ApiError title="Couldn’t check configuration changes" error={driftStatus.error} onRetry={driftStatus.refetch} />
      <PageTitle title="Config files" hint="Save edits to the selected file. A service restart is required for changes to take effect." />
      <div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-th-border bg-th-surface-s/60 px-3 py-1.5 text-xs font-medium text-th-text-m">
            <FileText aria-hidden="true" className="h-3.5 w-3.5" /> {configFiles.length} config files
          </span>
          <span className="inline-flex items-center gap-2 rounded-full border border-th-border bg-th-surface-s/60 px-3 py-1.5 text-xs font-medium text-th-text-m">
            <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" /> {totalSettings} settings
          </span>
          {driftStatus.error ? <span>Baseline status unavailable</span> : driftedCount > 0 ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-200">
              {driftedCount} drifted
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> All baselines current
            </span>
          )}
        </div>
      </div>
      <ConfigEditor files={configs.data ?? []} onSave={handleSave} onAcceptDrift={handleAcceptDrift} />
    </div>
  );
}

function ConfigPageSkeleton() {
  return (
    <div className="space-y-section">
      <div className="glass-panel p-panel space-y-2">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-full max-w-3xl" />
      </div>
      <div className="glass-panel overflow-hidden">
        <div className="border-b border-th-border-m/80 p-panel space-y-4">
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-32 rounded-full" />
            ))}
          </div>
        </div>
        <div className="space-y-section p-panel">
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="rounded-xl border border-th-border-m/80 bg-th-bg-s/40 p-panel space-y-5">
              <div className="space-y-2">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-7 w-32" />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {Array.from({ length: 4 }).map((__, fieldIndex) => (
                  <div key={fieldIndex} className="space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-11 w-full rounded-xl" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="border-t border-th-border-m/80 p-panel">
          <Skeleton className="h-11 w-44 rounded-xl" />
        </div>
      </div>
    </div>
  );
}