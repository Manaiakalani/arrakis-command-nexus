'use client';

import { SettingsFinder } from './SettingsFinder';
import { useNavigationGuard } from '@/hooks/useNavigationGuard';
import { mutate } from 'swr';
import { PageTitle, ViewPicker } from '@/components/Workspace';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Download,
  Globe,
  Key,
  Link2,
  Lock,
  LockOpen,
  Palette,
  Plus,
  Save,
  Server,
  Shield,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { MfaPanel } from '@/components/MfaPanel';
import { Skeleton } from '@/components/Skeleton';
import { useToast } from '@/components/ToastProvider';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';

type SettingsData = Record<string, Record<string, unknown>>;

interface SettingsClientProps {
  initialSettings: SettingsData;
  initialAdmins: Array<{ id: number; username: string; role: string; enabled: boolean; hasPassword: boolean; mfaEnabled: boolean; createdAt: string | null; lastLogin: string | null }>;
}

import { RoleMatrix, useAccess } from '@/components/RoleAccess';

export default function SettingsClient({ initialSettings, initialAdmins }: SettingsClientProps) {
  const { toast } = useToast();
  const [view, setView] = useState('Preferences');
  const { operate, edit } = useAccess();
  const [changes, setChanges] = useState<string[]>([]);
  const [identityDraft, confirmIdentity] = useState<{worldName: string; externalAddress: string} | null>(null);
  useNavigationGuard(changes.length > 0);
  const clearChange = useCallback((key: string) => {
    setChanges(current => current.filter(name => name !== key));
  }, []);
  const sectionViews: Record<string, string> = {
    general: 'Preferences', appearance: 'Preferences', identity: 'Server access', security: 'Security', integrations: 'Integrations',
  };
  function trackChanges(form: HTMLFormElement) {
    const key = form.id.slice('settings-'.length);
    const changed = Array.from(form.elements).some(field => {
      if (field instanceof HTMLSelectElement) {
        const initial = Array.from(field.options).find(option => option.defaultSelected) ?? field.options[0];
        return initial?.value !== field.value;
      }
      if (field instanceof HTMLInputElement && field.type === 'checkbox') return field.checked !== field.defaultChecked;
      return (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== field.defaultValue;
    });
    if (changed) setChanges(current => current.includes(key) ? current : [...current, key]);
    else clearChange(key);
  }
  const pending = changes.find(key => sectionViews[key] === view) ?? changes[0];
  const [pendingRemoveAdminId, setPendingRemoveAdminId] = useState<number | null>(null);

  const [passwordTarget, setPasswordTarget] = useState<{ id: number; username: string } | null>(null);
  const [passwordDraft, setPasswordDraft] = useState('');
  const settings = useApiSWR('api/settings', () => apiClient.getSettings(), { initialData: initialSettings });
  const admins = useApiSWR('api/settings/admins', () => apiClient.getAdmins(), { initialData: initialAdmins });
  const [saving, setSaving] = useState<string | null>(null);
  const [newAdmin, setNewAdmin] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newAdminRole, setNewAdminRole] = useState('operator');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const general = useMemo(() => (settings.data?.general ?? {}) as Record<string, unknown>, [settings.data]);
  const security = useMemo(() => (settings.data?.security ?? {}) as Record<string, unknown>, [settings.data]);
  const integrations = useMemo(() => (settings.data?.integrations ?? {}) as Record<string, unknown>, [settings.data]);
  const appearance = useMemo(() => (settings.data?.appearance ?? {}) as Record<string, unknown>, [settings.data]);

  const serverPassword = useApiSWR('api/settings/server-password', () => apiClient.getServerPassword(), { initialData: { enabled: false, hasPassword: false } });
  const [passwordEnabled, setPasswordEnabled] = useState<boolean | null>(null);
  const [passwordValue, setPasswordValue] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const serverIdentity = useApiSWR('api/settings/server-identity', () => apiClient.getServerIdentity(), { initialData: { worldName: '', externalAddress: 'auto' } });
  const [savingIdentity, setSavingIdentity] = useState(false);

  const effectivePasswordEnabled = passwordEnabled ?? (serverPassword.data?.enabled ?? false);

  const saveSection = useCallback(async (section: string, data: Record<string, unknown>) => {
    setSaving(section);
    try {
      const saved = await apiClient.updateSettingsSection(section, data);
      clearChange(section);
      if (section === 'appearance') await mutate('api/settings/appearance', saved, { revalidate: false });
      await settings.refetch();
      toast(`${section.charAt(0).toUpperCase()}${section.slice(1)} settings saved.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : `Failed to save ${section} settings.`;
      toast(`Failed to save ${section} settings: ${message}`, 'error');
    } finally {
      setSaving(null);
    }
  }, [clearChange, settings, toast]);

  const handleExport = useCallback(async () => {
    try {
      const data = await apiClient.exportSettings();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `nexus-settings-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast('Settings exported.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to export settings.';
      toast(`Failed to export settings: ${message}`, 'error');
    }
  }, [toast]);

  const handleImport = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      const payload = JSON.parse(text);
      await apiClient.importSettings(payload);
      await mutate('api/settings/appearance');
      await settings.refetch();
      toast('Settings imported.', 'success');
    } catch (error) {
      const message = error instanceof SyntaxError
        ? 'Invalid JSON file.'
        : error instanceof Error
          ? error.message
          : 'Failed to import settings.';
      toast(`Failed to import settings: ${message}`, 'error');
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [settings, toast]);

  const handleAddAdmin = useCallback(async () => {
    const username = newAdmin.trim();
    if (!username) return;
    if (newAdminPassword && newAdminPassword.length < 12) {
      toast('Password must be at least 12 characters.', 'error');
      return;
    }
    try {
      await apiClient.addAdmin(username, newAdminRole, newAdminPassword || undefined);
      setNewAdmin('');
      setNewAdminPassword('');
      setNewAdminRole('operator');
      await admins.refetch();
      toast('Administrator added.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to add administrator.';
      toast(`Failed to add administrator: ${message}`, 'error');
    }
  }, [newAdmin, newAdminPassword, newAdminRole, admins, toast]);

  const handleSetAdminPassword = useCallback(async (adminId: number, username: string, password: string) => {
    if (password.length < 12) {
      toast('Password must be at least 12 characters.', 'error');
      return;
    }
    try {
      await apiClient.setAdminPassword(adminId, password);
      await admins.refetch();
      toast(`Password set for ${username}. Their existing sessions were signed out.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to set password.';
      toast(`Failed to set password: ${message}`, 'error');
    }
  }, [admins, toast]);

  const confirmRemoveAdmin = useCallback((id: number) => {
    setPendingRemoveAdminId(id);
  }, []);

  const handleRemoveAdmin = useCallback(async (id: number) => {
    setPendingRemoveAdminId(null);
    try {
      await apiClient.removeAdmin(id);
      await admins.refetch();
      toast('Administrator removed.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to remove administrator.';
      toast(`Failed to remove administrator: ${message}`, 'error');
    }
  }, [admins, toast]);

  const handleToggleAdmin = useCallback(async (id: number, enabled: boolean) => {
    try {
      await apiClient.updateAdmin(id, { enabled });
      await admins.refetch();
      toast(`Administrator ${enabled ? 'enabled' : 'disabled'}.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update administrator.';
      toast(`Failed to update administrator: ${message}`, 'error');
    }
  }, [admins, toast]);

  const handleChangeRole = useCallback(async (id: number, role: string) => {
    try {
      await apiClient.updateAdmin(id, { role });
      await admins.refetch();
      toast(`Role updated to ${role}.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update role.';
      toast(`Failed to update role: ${message}`, 'error');
    }
  }, [admins, toast]);

  const handleSavePassword = useCallback(async (enabled: boolean) => {
    setSavingPassword(true);
    try {
      const result = await apiClient.setServerPassword(enabled, passwordValue || undefined);
      setPasswordEnabled(result.enabled);
      await serverPassword.refetch();
      const restartedCount = result.restarted?.length ?? 0;
      toast(
        enabled
          ? `Password protection enabled. ${restartedCount} game server(s) restarted.`
          : `Password protection disabled. ${restartedCount} game server(s) restarted.`,
        'success',
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update password.';
      toast(`Failed to update password: ${message}`, 'error');
    } finally {
      setSavingPassword(false);
    }
  }, [passwordValue, serverPassword, toast]);

  const handleSaveIdentity = useCallback(async (payload: { worldName: string; externalAddress: string }) => {
    setSavingIdentity(true);
    try {
      const result = await apiClient.updateServerIdentity(payload);
      clearChange('identity');
      await serverIdentity.refetch();
      const restartedCount = result.restarted?.length ?? 0;
      toast(`Server identity saved. ${restartedCount} game server(s) restarted.`, 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to update server identity.';
      toast(`Failed to update server identity: ${message}`, 'error');
    } finally {
      setSavingIdentity(false);
    }
  }, [clearChange, serverIdentity, toast]);

  const isLoading = settings.loading || admins.loading;

  if (isLoading) {
    return <SettingsPageSkeleton />;
  }

  return (
    <div className="space-y-section">
      <PageTitle title="Dashboard settings">
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <button type="button" className="dune-button-muted" onClick={handleExport}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />
            <span>Export<span className="max-sm:sr-only"> Settings</span></span>
          </button>
          <button type="button" className="dune-button-muted" disabled={!operate || !!changes.length} title={changes.length ? "Save or discard changes before importing" : undefined} onClick={() => fileInputRef.current?.click()}>
            <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
            <span>Import<span className="max-sm:sr-only"> Settings</span></span>
          </button>
          <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImport} aria-label="Import settings file" />
        </div>
      </PageTitle>
      <SettingsFinder open={setView} />
      <ViewPicker options={['Preferences', 'Server access', 'Security', 'Integrations']} value={view} onChange={setView} />
      <div data-settings-view="Preferences" hidden={view !== 'Preferences'}>
        <div className="grid gap-section lg:grid-cols-2">
          <section className="glass-panel p-panel">
            <div className="mb-4 flex items-center gap-2 text-amber-800 dark:text-amber-400">
              <Server className="h-5 w-5" aria-hidden="true" />
              <h3 className="text-lg font-semibold text-th-text">General</h3>
            </div>
            <p className="mb-4 text-xs text-th-text-m">
              These labels appear only on the dashboard. To rename the game server, open Server access and edit Server identity.
            </p>
            <form id="settings-general" onChange={event => trackChanges(event.currentTarget)}
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                saveSection('general', {
                  serverDescription: fd.get('serverDescription') as string,
                  motd: fd.get('motd') as string,
                  timezone: fd.get('timezone') as string,
                });
              }}
            >
              <div>
                <label htmlFor="serverDescription" className="block text-sm font-medium text-th-text-s">Description</label>
                <input id="serverDescription" name="serverDescription" className="dune-input mt-1 w-full" defaultValue={general.serverDescription as string ?? ''} key={`sd-${general.serverDescription}`} />
              </div>
              <div>
                <label htmlFor="motd" className="block text-sm font-medium text-th-text-s">Message of the day</label>
                <textarea id="motd" name="motd" rows={2} className="dune-input mt-1 w-full resize-none" defaultValue={general.motd as string ?? ''} key={`motd-${general.motd}`} />
              </div>
              <div>
                <label htmlFor="timezone" className="block text-sm font-medium text-th-text-s">Timezone</label>
                <input id="timezone" name="timezone" className="dune-input mt-1 w-full" defaultValue={general.timezone as string ?? ''} key={`tz-${general.timezone}`} />
              </div>
              <button type="submit" className="dune-button" disabled={!edit || saving === 'general'}>
                <Save className="mr-2 h-4 w-4" aria-hidden="true" /> {saving === 'general' ? 'Saving\u2026' : 'Save general'}
              </button>
            </form>
          </section>

          <section className="glass-panel p-panel">
            <div className="mb-4 flex items-center gap-2 text-purple-400">
              <Palette className="h-5 w-5" aria-hidden="true" />
              <h3 className="text-lg font-semibold text-th-text">Appearance</h3>
            </div>
            <form id="settings-appearance" onChange={event => trackChanges(event.currentTarget)}
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                saveSection('appearance', {
                  accentColor: fd.get('accentColor') as string,
                  compactMode: fd.get('compactMode') === 'on',
                  showPublicStatus: fd.get('showPublicStatus') === 'on',
                });
              }}
            >
              <div>
                <label htmlFor="accentColor" className="block text-sm font-medium text-th-text-s">Accent color</label>
                <select id="accentColor" name="accentColor" className="dune-input mt-1 w-full" defaultValue={appearance.accentColor as string ?? 'amber'} key={`ac-${appearance.accentColor}`} aria-label="Accent color">
                  <option value="amber">Amber (default)</option>
                  <option value="blue">Blue</option>
                  <option value="emerald">Emerald</option>
                  <option value="rose">Rose</option>
                  <option value="violet">Violet</option>
                </select>
              </div>
              <div className="flex items-center gap-3">
                <input id="compactMode" name="compactMode" type="checkbox" className="h-4 w-4 rounded border-th-border bg-th-surface accent-th-accent" defaultChecked={appearance.compactMode as boolean ?? false} key={`cm-${appearance.compactMode}`} />
                <label htmlFor="compactMode" className="text-sm font-medium text-th-text-s">Compact mode</label>
              </div>
              <div className="flex items-center gap-3">
                <input id="showPublicStatus" name="showPublicStatus" type="checkbox" className="h-4 w-4 rounded border-th-border bg-th-surface accent-th-accent" defaultChecked={appearance.showPublicStatus as boolean ?? true} key={`ps-${appearance.showPublicStatus}`} />
                <label htmlFor="showPublicStatus" className="text-sm font-medium text-th-text-s">Show public status page</label>
              </div>
              <button type="submit" className="dune-button" disabled={!edit || saving === 'appearance'}>
                <Save className="mr-2 h-4 w-4" aria-hidden="true" /> {saving === 'appearance' ? 'Saving\u2026' : 'Save appearance'}
              </button>
            </form>
          </section>
        </div>
      </div>
      <div data-settings-view="Server access" hidden={view !== 'Server access'}>
        <div className="grid gap-section lg:grid-cols-2">
          {/* Server access — password toggle */}
          <div className="glass-panel p-panel">
            <div className="mb-4 flex items-center gap-2">
              {effectivePasswordEnabled
                ? <Lock className="h-5 w-5 text-amber-800 dark:text-amber-400" aria-hidden="true" />
                : <LockOpen className="h-5 w-5 text-emerald-800 dark:text-emerald-400" aria-hidden="true" />}
              <h2 className="text-xl font-semibold text-th-text">Server access</h2>
              <span className={`ml-auto rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                effectivePasswordEnabled
                  ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                  : 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
              }`}>
                {effectivePasswordEnabled ? 'Password protected' : 'Open access'}
              </span>
            </div>
            <p className="mb-4 text-sm text-th-text-m">
              When enabled, players must enter a password to join. Changing this setting immediately restarts the
              game servers. The password is preserved when disabled so you can re-enable it later.
            </p>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
              <div className="flex-1">
                <label htmlFor="serverPassword" className="block text-sm font-medium text-th-text-s">
                  Join password{!effectivePasswordEnabled && serverPassword.data?.hasPassword ? ' (stored, not active)' : ''}
                </label>
                <input
                  id="serverPassword"
                  type="password"
                  className="dune-input mt-1 w-full"
                  placeholder={serverPassword.data?.hasPassword ? '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022' : 'Enter a password\u2026'}
                  value={passwordValue}
                  onChange={(e) => setPasswordValue(e.target.value)}
                  disabled={!operate || savingPassword}
                />
              </div>
              <div className="flex gap-3">
                {effectivePasswordEnabled ? (
                  <button
                    type="button"
                    className="dune-button-muted"
                    onClick={() => handleSavePassword(false)}
                    disabled={!operate || savingPassword}
                  >
                    <LockOpen className="mr-2 h-4 w-4" aria-hidden="true" />
                    {savingPassword ? 'Disabling\u2026' : 'Disable password'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="dune-button"
                    onClick={() => handleSavePassword(true)}
                    disabled={!operate || savingPassword || (!passwordValue && !serverPassword.data?.hasPassword)}
                  >
                    <Lock className="mr-2 h-4 w-4" aria-hidden="true" />
                    {savingPassword ? 'Enabling\u2026' : 'Enable password'}
                  </button>
                )}
              </div>
            </div>
            {!effectivePasswordEnabled && (
              <p className="mt-3 text-xs text-emerald-800 dark:text-emerald-400">
                Server is publicly visible in the in-game browser. Players can join without a password.
              </p>
            )}
          </div>

          {/* Server identity — in-game name + broadcast address */}
          <div className="glass-panel p-panel">
            <div className="mb-4 flex items-center gap-2">
              <Globe className="h-5 w-5 text-amber-800 dark:text-amber-400" aria-hidden="true" />
              <h2 className="text-xl font-semibold text-th-text">Server identity</h2>
            </div>
            <p className="mb-4 text-sm text-th-text-m">
              The name players see in the in-game server browser and the address they use to connect.
              Saving recreates the game-server containers so the new values take effect, which briefly
              interrupts active sessions.
            </p>
            <form id="settings-identity" onChange={event => trackChanges(event.currentTarget)}
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                confirmIdentity({
                  worldName: ((fd.get('worldName') as string) ?? '').trim(),
                  externalAddress: ((fd.get('externalAddress') as string) ?? '').trim() || 'auto',
                });
              }}
            >
              <div>
                <label htmlFor="worldName" className="block text-sm font-medium text-th-text-s">In-game server name</label>
                <input
                  id="worldName"
                  name="worldName"
                  maxLength={64}
                  className="dune-input mt-1 w-full"
                  defaultValue={serverIdentity.data?.worldName ?? ''}
                  key={`wn-${serverIdentity.data?.worldName}`}
                  disabled={!operate || savingIdentity}
                />
                <p className="mt-1 text-xs text-th-text-m">
                  Shown in the in-game server browser (WORLD_NAME). Apostrophes, double quotes, and the | character are not allowed.
                </p>
              </div>
              <div>
                <label htmlFor="externalAddress" className="block text-sm font-medium text-th-text-s">Broadcast address</label>
                <input
                  id="externalAddress"
                  name="externalAddress"
                  className="dune-input mt-1 w-full"
                  placeholder="auto"
                  defaultValue={serverIdentity.data?.externalAddress ?? 'auto'}
                  key={`ea-${serverIdentity.data?.externalAddress}`}
                  disabled={!operate || savingIdentity}
                />
                <p className="mt-1 text-xs text-th-text-m">
                  Public IP or hostname players connect to (EXTERNAL_ADDRESS). Use <span className="font-mono">auto</span> to
                  detect it automatically. An incorrect value can make the server unreachable.
                </p>
              </div>
              <button type="submit" className="dune-button" disabled={!operate || savingIdentity}>
                <Save className="mr-2 h-4 w-4" aria-hidden="true" /> {savingIdentity ? 'Saving\u2026' : 'Save and restart servers'}
              </button>
            </form>
          </div>
        </div>
      </div>
      <div data-settings-view="Security" hidden={view !== 'Security'}>
        <div className="space-y-section">
          <section className="glass-panel p-panel">
            <div className="mb-4 flex items-center gap-2 text-red-600 dark:text-red-400">
              <Shield className="h-5 w-5" aria-hidden="true" />
              <h3 className="text-lg font-semibold text-th-text">Security</h3>
            </div>
            <form id="settings-security" onChange={event => trackChanges(event.currentTarget)}
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                saveSection('security', {
                  sessionTimeoutMinutes: Number(fd.get('sessionTimeout')),
                  mfaEnabled: fd.get('mfaEnabled') === 'on',
                  ipAllowlist: (fd.get('ipAllowlist') as string).split(',').map((s) => s.trim()).filter(Boolean),
                });
              }}
            >
              <div>
                <label htmlFor="sessionTimeout" className="block text-sm font-medium text-th-text-s">Session timeout (minutes)</label>
                <input id="sessionTimeout" name="sessionTimeout" type="number" min={5} max={1440} className="dune-input mt-1 w-full" defaultValue={security.sessionTimeoutMinutes as number ?? 60} key={`st-${security.sessionTimeoutMinutes}`} />
              </div>
              <div className="flex items-center gap-3">
                <input id="mfaEnabled" name="mfaEnabled" type="checkbox" className="h-4 w-4 rounded border-th-border bg-th-surface accent-th-accent" defaultChecked={security.mfaEnabled as boolean ?? false} key={`mfa-${security.mfaEnabled}`} />
                <label htmlFor="mfaEnabled" className="text-sm font-medium text-th-text-s">Enable multi-factor authentication</label>
              </div>
              <div>
                <label htmlFor="ipAllowlist" className="block text-sm font-medium text-th-text-s">IP allowlist (comma-separated)</label>
                <input id="ipAllowlist" name="ipAllowlist" className="dune-input mt-1 w-full" placeholder="Blank allows all IPs" defaultValue={Array.isArray(security.ipAllowlist) ? (security.ipAllowlist as string[]).join(', ') : ''} key={`ip-${JSON.stringify(security.ipAllowlist)}`} />
              </div>
              <button type="submit" className="dune-button" disabled={!operate || saving === 'security'}>
                <Save className="mr-2 h-4 w-4" aria-hidden="true" /> {saving === 'security' ? 'Saving\u2026' : 'Save security'}
              </button>
            </form>
            <MfaPanel />
          </section>

        {/* Admin management */}
        <div className="glass-panel overflow-hidden">
          <div className="border-b border-th-border-m/80 p-panel">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-400">
              <Key className="h-5 w-5" aria-hidden="true" />
              <div>
                <h2 className="text-xl font-semibold text-th-text">Administrators</h2>
              </div>
            </div>
            <p className="mt-2 text-sm text-th-text-m">
              Track who has access to the Command Nexus. Assign roles to control access levels.
            </p>
            <RoleMatrix />
          </div>

          <fieldset disabled={!operate} className="min-w-0 divide-y divide-th-border-m/80">
            {(admins.data ?? []).map((admin) => {
              const roleBadge = admin.role === 'viewer'
                ? 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300'
                : admin.role === 'editor'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300';
              return (
                <div key={admin.id} className="flex flex-wrap items-center justify-between gap-4 p-panel">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-400">
                      <UserPlus className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-medium text-th-text [overflow-wrap:anywhere]">{admin.username}</p>
                      <p className="text-xs text-th-text-m">
                        <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${roleBadge}`}>{admin.role}</span>
                        {' '}&middot; {admin.enabled ? 'Active' : 'Disabled'}
                        {admin.mfaEnabled ? ' \u00b7 MFA on' : ''}
                        {admin.lastLogin ? ` \u00b7 Last seen ${new Date(admin.lastLogin).toLocaleDateString()}` : ''}
                      </p>
                      {!admin.hasPassword ? (
                        <p className="mt-1 text-xs text-amber-800 dark:text-amber-400">
                          No password set — this account cannot sign in yet.
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={admin.role}
                      onChange={(e) => void handleChangeRole(admin.id, e.target.value)}
                      className="dune-input text-xs"
                      aria-label={`Role for ${admin.username}`}
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Editor</option>
                      <option value="operator">Operator</option>
                    </select>
                    <button
                      type="button"
                      className="dune-button-muted text-xs"
                      onClick={() => {
                        setPasswordTarget({ id: admin.id, username: admin.username });
                        setPasswordDraft('');
                      }}
                    >
                      {admin.hasPassword ? 'Reset password' : 'Set password'}
                    </button>
                    <button
                      type="button"
                      className="dune-button-muted text-xs"
                      onClick={() => handleToggleAdmin(admin.id, !admin.enabled)}
                    >
                      {admin.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      className="dune-button-muted text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300"
                      onClick={() => confirmRemoveAdmin(admin.id)}
                      aria-label={`Remove ${admin.username}`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
            {(admins.data ?? []).length === 0 ? (
              <div className="px-panel py-7 sm:py-9 text-center text-th-text-m">
                No administrators registered. Use the form below to track team members with dashboard access.
              </div>
            ) : null}
          </fieldset>

          <div className="border-t border-th-border-m/80 p-panel">
            <form
              className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                handleAddAdmin();
              }}
            >
              <div className="flex-1">
                <label htmlFor="newAdminUser" className="block text-sm font-medium text-th-text-s">Add administrator</label>
                <input
                  id="newAdminUser"
                  className="dune-input mt-1 w-full"
                  placeholder="Username"
                  value={newAdmin}
                  onChange={(e) => setNewAdmin(e.target.value)}
                />
              </div>
              <div className="flex-1">
                <label htmlFor="newAdminPassword" className="block text-sm font-medium text-th-text-s">Password (optional)</label>
                <input
                  id="newAdminPassword"
                  type="password"
                  autoComplete="new-password"
                  className="dune-input mt-1 w-full"
                  placeholder="Blank disables sign-in"
                  value={newAdminPassword}
                  onChange={(e) => setNewAdminPassword(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="newAdminRole" className="block text-sm font-medium text-th-text-s">Role</label>
                <select
                  id="newAdminRole"
                  aria-describedby="newAdminRoleDescription"
                  className="dune-input mt-1"
                  value={newAdminRole}
                  onChange={(e) => setNewAdminRole(e.target.value)}
                >
                  <option value="viewer">Viewer</option>
                  <option value="editor">Editor</option>
                  <option value="operator">Operator</option>
                </select>
                <p id="newAdminRoleDescription" className="mt-2 text-sm text-th-text-m">
                  {newAdminRole === 'viewer' && 'View server status, players and activity.'}
                  {newAdminRole === 'editor' && 'Also edit gameplay configuration, moderate players and manage characters.'}
                  {newAdminRole === 'operator' && 'Also manage accounts, backups, updates and server lifecycle actions.'}
                </p>
              </div>
              <button type="submit" className="dune-button" disabled={!operate || !newAdmin.trim()}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add
              </button>
            </form>
        </div>
      </div>
        </div>
      </div>
      <div data-settings-view="Integrations" hidden={view !== 'Integrations'}>
        <div className="space-y-section">
          <section className="glass-panel p-panel">
            <div className="mb-4 flex items-center gap-2 text-blue-400">
              <Link2 className="h-5 w-5" aria-hidden="true" />
              <h3 className="text-lg font-semibold text-th-text">Integrations</h3>
            </div>
            <form id="settings-integrations" onChange={event => trackChanges(event.currentTarget)}
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                saveSection('integrations', {
                  grafanaUrl: fd.get('grafanaUrl') as string,
                  prometheusUrl: fd.get('prometheusUrl') as string,
                 uptimeKumaUrl: fd.get('uptimeKumaUrl') as string,
                 uptimeKumaPushToken: fd.get('uptimeKumaPushToken') as string,
               });
             }}
            >
             <div>
               <label htmlFor="grafanaUrl" className="block text-sm font-medium text-th-text-s">Grafana URL</label>
               <input id="grafanaUrl" name="grafanaUrl" type="url" className="dune-input mt-1 w-full" placeholder="https://grafana.test" defaultValue={integrations.grafanaUrl as string ?? ''} key={`gf-${integrations.grafanaUrl}`} />
             </div>
             <div>
               <label htmlFor="prometheusUrl" className="block text-sm font-medium text-th-text-s">Prometheus URL</label>
               <input id="prometheusUrl" name="prometheusUrl" type="url" className="dune-input mt-1 w-full" placeholder="https://metrics.test" defaultValue={integrations.prometheusUrl as string ?? ''} key={`pm-${integrations.prometheusUrl}`} />
             </div>
             <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4">
               <p className="mb-3 text-sm font-medium text-emerald-800 dark:text-emerald-300">Uptime Kuma</p>
               <div className="space-y-3">
                 <div>
                   <label htmlFor="uptimeKumaUrl" className="block text-sm font-medium text-th-text-s">Instance URL</label>
                   <input id="uptimeKumaUrl" name="uptimeKumaUrl" type="url" className="dune-input mt-1 w-full" placeholder="https://status.test" defaultValue={integrations.uptimeKumaUrl as string ?? ''} key={`uk-${integrations.uptimeKumaUrl}`} />
                 </div>
                 <div>
                   <label htmlFor="uptimeKumaPushToken" className="block text-sm font-medium text-th-text-s">Push monitor token</label>
                   <input id="uptimeKumaPushToken" name="uptimeKumaPushToken" className="dune-input mt-1 w-full" placeholder="abc123…" defaultValue={integrations.uptimeKumaPushToken as string ?? ''} key={`ukt-${integrations.uptimeKumaPushToken}`} />
                   <p className="mt-1 text-xs text-th-text-m">Found in your Push monitor&apos;s URL: /api/push/[token]</p>
                 </div>
               </div>
             </div>
              <button type="submit" className="dune-button" disabled={!operate || saving === 'integrations'}>
                <Save className="mr-2 h-4 w-4" aria-hidden="true" /> {saving === 'integrations' ? 'Saving\u2026' : 'Save integrations'}
              </button>
            </form>
          </section>
        </div>
      </div>

      {pending && <div className="sticky bottom-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-th-border bg-th-surface p-3 shadow-lg" role="region" aria-label="Pending settings">
        <span className="mr-auto text-sm font-medium" role="status">Unsaved {pending} {changes.length > 1 && '(+' + (changes.length - 1) + ')'}</span>
        {sectionViews[pending] !== view ? (
          <button className="dune-button-muted" onClick={() => setView(sectionViews[pending])}>Review changes</button>
        ) : <>
          <button className="dune-button-muted" disabled={!!saving || savingIdentity} onClick={() => {
            (document.getElementById('settings-' + pending) as HTMLFormElement).reset();
            clearChange(pending);
          }}>Discard</button>
          <button type="submit" form={'settings-' + pending} className="dune-button"
            disabled={!!saving || savingIdentity || (['general', 'appearance'].includes(pending) ? !edit : !operate)}>
            {pending === 'identity' ? 'Review restart' : 'Save changes'}
          </button>
        </>}
      </div>}
      <ConfirmDialog open={!!identityDraft} title="Save and restart servers?"
        message="Changes to the server identity restart game servers and disconnect active players."
        confirmLabel="Save and restart" variant="danger" onCancel={() => confirmIdentity(null)}
        onConfirm={() => {
          if (operate && identityDraft) void handleSaveIdentity(identityDraft);
          confirmIdentity(null);
        }} />
      <ConfirmDialog
        open={pendingRemoveAdminId !== null}
        title="Remove Administrator"
        message={'Remove ' + (admins.data?.find(admin => admin.id === pendingRemoveAdminId)?.username ?? 'this administrator') + '? They will lose dashboard access.'}
        confirmLabel="Remove"
        variant="danger"
        onConfirm={() => { if (pendingRemoveAdminId !== null) void handleRemoveAdmin(pendingRemoveAdminId); }}
        onCancel={() => setPendingRemoveAdminId(null)}
      />
      <ConfirmDialog
        open={passwordTarget !== null}
        title={`Set password for ${passwordTarget?.username ?? 'administrator'}`}
        message="At least 12 characters. Their existing sessions will be signed out."
        confirmLabel="Set password"
        onCancel={() => {
          setPasswordTarget(null);
          setPasswordDraft('');
        }}
        onConfirm={() => {
          if (!passwordTarget) return;
          const target = passwordTarget;
          const password = passwordDraft;
          setPasswordTarget(null);
          setPasswordDraft('');
          void handleSetAdminPassword(target.id, target.username, password);
        }}
      >
        <label htmlFor="admin-password-draft" className="mb-1.5 block text-sm font-medium text-th-text-s">
          New password
        </label>
        <input
          id="admin-password-draft"
          type="password"
          autoComplete="new-password"
          className="dune-input"
          value={passwordDraft}
          onChange={(event) => setPasswordDraft(event.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}

function SettingsPageSkeleton() {
  return (
    <div className="space-y-section">
      <div className="glass-panel border-amber-500/20 bg-amber-500/10 p-panel space-y-2">
        <Skeleton className="h-3 w-28 bg-amber-500/20" />
        <Skeleton className="h-8 w-56 bg-amber-500/20" />
        <Skeleton className="h-4 w-full max-w-3xl bg-amber-500/20" />
      </div>
      <div className="glass-panel p-panel space-y-3">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-72" />
        <div className="flex gap-3">
          <Skeleton className="h-11 w-40 rounded-xl" />
          <Skeleton className="h-11 w-40 rounded-xl" />
        </div>
      </div>
      <div className="grid gap-section lg:grid-cols-2">
        {Array.from({ length: 4 }).map((_, index) => (
          <section key={index} className="glass-panel p-panel space-y-4">
            <div className="flex items-center gap-2">
              <Skeleton className="h-5 w-5 rounded" />
              <Skeleton className="h-7 w-28" />
            </div>
            {Array.from({ length: 4 }).map((__, fieldIndex) => (
              <div key={fieldIndex} className="space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-11 w-full rounded-xl" />
              </div>
            ))}
            <Skeleton className="h-11 w-32 rounded-xl" />
          </section>
        ))}
      </div>
      <div className="glass-panel overflow-hidden">
        <div className="border-b border-th-border-m/80 p-panel space-y-2">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-full max-w-2xl" />
        </div>
        <div className="divide-y divide-th-border-m/80">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index} className="flex items-center justify-between p-panel">
              <div className="flex items-center gap-3">
                <Skeleton className="h-9 w-9 rounded-full" />
                <div className="space-y-2">
                  <Skeleton className="h-5 w-28" />
                  <Skeleton className="h-4 w-40" />
                </div>
              </div>
              <div className="flex gap-2">
                <Skeleton className="h-9 w-20 rounded-xl" />
                <Skeleton className="h-9 w-9 rounded-xl" />
              </div>
            </div>
          ))}
        </div>
        <div className="border-t border-th-border-m/80 p-panel">
          <div className="grid items-end gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-11 w-full rounded-xl" />
            </div>
            <Skeleton className="h-11 w-20 rounded-xl" />
          </div>
        </div>
      </div>



    </div>
  );
}
