'use client';

import { WindowedItems } from '@/components/WindowedItems';

import { PageTitle, Readings } from '@/components/Workspace';
import {
  AlertTriangle,
  Backpack,
  Radio,
  Shirt,
  Sparkles,
  Swords,
  Tractor,
  Utensils,
  Wrench,
  Zap,
  Check,
  Coins,
  Droplets,
  Flame,
  Loader2,
  MapPin,
  Package,
  Pickaxe,
  RefreshCcw,
  Save,
  Search,
  Server,
  UserCog,
} from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import useSWR from 'swr';

import { ApiError } from '@/components/ApiError';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useAccess } from '@/components/RoleAccess';
import { CharacterContext } from '@/components/CharacterContext';
import { useNavigationGuard } from '@/hooks/useNavigationGuard';
import { grantItemName, type GrantItemRef } from '@/lib/grant-catalog';
import { GrantCatalog } from '@/components/GrantCatalog';
import { useApiSWR } from '@/hooks/useApiSWR';
import { useToast } from '@/components/ToastProvider';
import { apiClient } from '@/lib/api';
import type { CharacterRecord, CharacterStatField, CharacterStatsSchema } from '@/lib/types';
import { cn } from '@/lib/utils';

type SaveState = {
  tone: 'success' | 'error';
  message: string;
} | null;

type GrantResult = {
  tone: 'success' | 'error' | 'staged';
  title: string;
  message: string;
  relogRequired?: boolean;
};

type CategoryKey = 'stats' | 'spice' | 'economy' | 'specialization';

const categoryMeta: Record<CategoryKey, { label: string; icon: typeof Droplets; description: string }> = {
  stats: {
    label: 'Vitals',
    icon: Droplets,
    description: 'Health, hydration, and survival stats.',
  },
  spice: {
    label: 'Spice',
    icon: Flame,
    description: 'Spice levels, addiction, tolerance, and Eyes of Ibad.',
  },
  economy: {
    label: 'Economy',
    icon: Coins,
    description: 'Solari currency and wallet balances.',
  },
  specialization: {
    label: 'Specialization',
    icon: Pickaxe,
    description: 'Tech knowledge and specialization points.',
  },
};

const initialSchema: CharacterStatsSchema = {
  stats: [],
  summary: {
    mutationsEnabled: false,
    editableStats: 0,
    categories: ['stats', 'spice', 'economy', 'specialization'],
  },
};

function subscribeToHash(listener: () => void) {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

function buildDraft(character: CharacterRecord | null, fields: CharacterStatField[]) {
  const keys = fields.length > 0 ? fields.map((field) => field.key) : Object.keys(character?.stats ?? {});
  return keys.reduce<Record<string, string>>((acc, key) => {
    const value = character?.stats?.[key];
    acc[key] = value === null || value === undefined ? '' : String(value);
    return acc;
  }, {});
}

function normalizeUpdates(fields: CharacterStatField[], draft: Record<string, string>) {
  return fields.reduce<Record<string, number | string | boolean>>((acc, field) => {
    const raw = draft[field.key];
    if (raw === undefined || raw.trim() === '') {
      return acc;
    }
    if (field.type === 'number') {
      const parsed = Number(raw);
      if (!Number.isNaN(parsed)) {
        acc[field.key] = parsed;
      }
      return acc;
    }
    acc[field.key] = raw;
    return acc;
  }, {});
}

export default function CharactersPage() {
  const { toast } = useToast();
  const characters = useApiSWR('api/characters', () => apiClient.getCharacters(), { refreshInterval: 30000, initialData: [] });
  const schema = useApiSWR('api/characters/stats-schema', () => apiClient.getCharacterStatsSchema());
  const [search, setSearch] = useState(() => typeof window === 'undefined' ? '' : new URLSearchParams(location.search).get('q') ?? '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedCharacter, setSelectedCharacter] = useState<CharacterRecord | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [activeCategory, setActiveCategory] = useState<CategoryKey>('stats');
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [characterError, setCharacterError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>(null);
  const [saving, setSaving] = useState(false);
  const [grantResult, setGrantResult] = useState<GrantResult | null>(null);
  useEffect(() => {
    if (grantResult) document.getElementById('grant-result')?.focus();
  }, [grantResult]);
  const [granting, setGranting] = useState(false);
  const [grantingLabel, setGrantingLabel] = useState<string | null>(null);
  const [grantConfirm, setGrantConfirm] = useState<{ title: string; message: string; items?: GrantItemRef[]; run: () => Promise<void> } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; message: string; confirmLabel?: string; variant?: 'danger' | 'default'; run: () => void } | null>(null);
  const { data: inventoryData = null, isLoading: loadingInventory, isValidating: refreshingInventory, error: inventoryError, mutate: loadInventory } = useSWR(
    selectedId ? (['character-inventory', selectedId] as const) : null,
    async ([, id]) => {
      const result = await apiClient.getCharacterInventory(id);
      return result.inventories;
    },
  );
  const [teleportX, setTeleportX] = useState('');
  const [teleportY, setTeleportY] = useState('');
  const [teleportZ, setTeleportZ] = useState('');
  const [teleporting, setTeleporting] = useState(false);
  const [teleportResult, setTeleportResult] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [activeGrantCat, setActiveGrantCat] = useState<string>('quick');

  const grantCategories = [
    { id: 'quick', label: 'Quick grants', icon: Zap },
    { id: 'combat', label: 'Combat & armor', icon: Swords },
    { id: 'tools', label: 'Tools', icon: Wrench },
    { id: 'vehicles', label: 'Vehicles', icon: Tractor },
    { id: 'materials', label: 'Materials', icon: Package },
    { id: 'survival', label: 'Survival', icon: Utensils },
    { id: 'apparel', label: 'Apparel', icon: Shirt },
    { id: 'cosmetics', label: 'Cosmetics & schematics', icon: Sparkles },
    { id: 'live', label: 'Live & special', icon: Radio },
  ];

  const filteredCharacters = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (characters.data ?? []).filter((character) => {
      if (!term) {
        return true;
      }
      return [character.name, character.id, character.metadata?.house, character.metadata?.clan]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
  }, [characters.data, search]);

  const availableCategories = useMemo<CategoryKey[]>(() => {
    const categories = schema.data?.summary?.categories ?? initialSchema.summary.categories;
    return categories.filter((category): category is CategoryKey => category in categoryMeta);
  }, [schema.data?.summary?.categories]);

  const fieldsByCategory = useMemo(() => {
    return (schema.data?.stats ?? []).reduce<Record<CategoryKey, CharacterStatField[]>>(
      (acc, field) => {
        if (field.category in acc) {
          acc[field.category as CategoryKey].push(field);
        }
        return acc;
      },
      {
        stats: [],
        spice: [],
        economy: [],
        specialization: [],
      },
    );
  }, [schema.data?.stats]);

  if (availableCategories.length > 0 && !availableCategories.includes(activeCategory)) {
    setActiveCategory(availableCategories[0]);
  }
  const baseline = buildDraft(selectedCharacter, schema.data?.stats ?? []);
  const dirty = !!selectedCharacter && Object.keys(draft).some(key => draft[key] !== baseline[key]);
  const [selection, setSelection] = useState<GrantItemRef[]>([]);
  const hasSelection = selection.length > 0;
  useNavigationGuard(dirty || hasSelection);
  const [grantRecipient, setGrantRecipient] = useState<string | null>(null);
  const choosingRecipient = useSyncExternalStore(
    subscribeToHash,
    () => location.hash === '#choose-recipient',
    () => false,
  );
  const nextSelectedId = hasSelection || dirty || granting || grantConfirm || saving || grantRecipient ? selectedId : choosingRecipient ? null : filteredCharacters.length === 0
    ? null
    : (!selectedId || !filteredCharacters.some((character) => character.id === selectedId)
      ? filteredCharacters[0].id
      : selectedId);
  if (nextSelectedId !== selectedId) {
    setSelectedId(nextSelectedId);
  }

  if (!selectedId && selectedCharacter !== null) {
    setSelectedCharacter(null);
    setDraft({});
    setCharacterError(null);
  }

  // Receiving the selected record must not itself start a second detail request.
  const editingSelection = dirty && selectedCharacter?.id === selectedId;
  useEffect(() => {
    if (!selectedId || editingSelection) return;

    let cancelled = false;
    void apiClient
      .getCharacter(selectedId)
      .then((character) => {
        if (cancelled) {
          return;
        }
        setSelectedCharacter(character);
        setDraft(buildDraft(character, schema.data?.stats ?? []));
        setCharacterError(null);
        setLoadedId(selectedId);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        const fallback = (characters.data ?? []).find((character) => character.id === selectedId) ?? null;
        setSelectedCharacter(fallback);
        setDraft(buildDraft(fallback, schema.data?.stats ?? []));
        setCharacterError(error instanceof Error ? error.message : 'Unable to load character details.');
        setLoadedId(selectedId);
      });

    return () => {
      cancelled = true;
    };
  }, [characters.data, schema.data?.stats, selectedId, editingSelection]);

  const loadingCharacter = Boolean(selectedId) && loadedId !== selectedId;
  const activeFields = fieldsByCategory[activeCategory] ?? [];
  const selectedSource = selectedCharacter?.source ?? 'unknown';
  const { role, edit } = useAccess();
  const previewOnly = schema.data?.summary?.previewOnly === true;
  const mutationsEnabled = edit && !previewOnly && !schema.error && !!schema.data?.summary?.mutationsEnabled;
  const canReviewGrants = mutationsEnabled || (edit && previewOnly && !schema.error);
  useEffect(() => {
    if (!grantRecipient || grantRecipient !== selectedCharacter?.id || !canReviewGrants) return;
    document.getElementById('grant-items')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    document.getElementById('item-lookup')?.focus({ preventScroll: true });
  }, [grantRecipient, selectedCharacter?.id, canReviewGrants]);
  const inGrants = !!grantRecipient && canReviewGrants;
  function performChoose(id: string) {
    setSelection([]);
    setGrantResult(null);
    setSaveState(null);
    if (choosingRecipient) history.replaceState(history.state, '', location.pathname + location.search);
    setGrantRecipient(choosingRecipient || inGrants ? id : null);
    setSelectedId(id);
  }
  function choose(id: string) {
    if (granting || saving || grantConfirm || pendingConfirm || (id === selectedId && !choosingRecipient)) return;
    if (dirty || hasSelection) {
      setPendingConfirm({
        title: 'Discard changes?',
        message: 'Discard unsaved changes and the current item selection?',
        confirmLabel: 'Discard',
        variant: 'danger',
        run: () => performChoose(id),
      });
      return;
    }
    performChoose(id);
  }
  const isEmpty = (characters.data ?? []).length === 0;

  const handleReset = async () => {
    if (!selectedId) {
      return;
    }
    setSaveState(null);
    setLoadedId(null);
    try {
      const character = await apiClient.getCharacter(selectedId);
      setSelectedCharacter(character);
      setDraft(buildDraft(character, schema.data?.stats ?? []));
      setCharacterError(null);
      setLoadedId(selectedId);
    } catch (error) {
      setCharacterError(error instanceof Error ? error.message : 'Unable to reload character.');
      setLoadedId(selectedId);
    }
  };

  const handleSave = async () => {
    if (!selectedId) {
      return;
    }

    setSaving(true);
    setSaveState(null);
    try {
      const updated = await apiClient.updateCharacter(selectedId, normalizeUpdates(schema.data?.stats ?? [], draft));
      setSelectedCharacter(updated);
      setDraft(buildDraft(updated, schema.data?.stats ?? []));
      setSaveState({ tone: 'success', message: `Updated ${updated.name}.` });
      await characters.refetch();
    } catch (error) {
      setSaveState({
        tone: 'error',
        message: error instanceof Error ? error.message : 'Unable to save character changes.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleGrantItem = async (templateId: string, amount: number) => {
    if (!selectedId) {
      setGrantResult({ tone: 'error', title: 'No character selected', message: 'Select a character before granting items.' });
      return;
    }
    const tid = templateId.trim();
    const qty = amount;
    if (!tid) {
      setGrantResult({ tone: 'error', title: 'Missing item', message: 'Enter an item template ID.' });
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
      setGrantResult({ tone: 'error', title: 'Invalid quantity', message: 'Quantity must be a whole number between 1 and 10000.' });
      return;
    }
    const online = String(selectedCharacter?.metadata?.online_status ?? '').toLowerCase() === 'online';
    const name = grantItemName(tid);
    setGrantConfirm({
      title: `Grant ${qty}× ${name}?`,
      message: `Recipient is ${online ? 'ONLINE — their next logout save may overwrite this slot. ' : ''}The row is written to the database. The character must fully log out and back in for the item to appear.`,
      run: () => executeGrantItem(tid, qty),
    });
  };

  const executeGrantItem = async (tid: string, qty: number) => {
    if (!selectedId) return;
    const name = grantItemName(tid);
    setGranting(true);
    setGrantingLabel(name);
    setGrantResult(null);
    try {
      const result = await apiClient.grantItem(selectedId, tid, qty);
      if (result.inventory_status === 'unconfirmed') {
        setGrantResult({ tone: 'error', title: 'Delivery unconfirmed', message: name + ' was previously staged. Check inventory before granting again.' });
        return;
      }
      const stackCount = Array.isArray(result.item_ids) ? result.item_ids.length : 1;
      setGrantResult({
        tone: 'staged',
        title: `Staged ${qty}× ${name}${stackCount > 1 ? ` (${stackCount} stacks)` : ''}`,
        message: `Item #${result.item_id}${stackCount > 1 ? ` (+${stackCount - 1} more)` : ''} written to the database.${result.warning ? `\n${result.warning}` : ''}`,
        relogRequired: true,
      });
    } catch (error) {
      setGrantResult({ tone: 'error', title: 'Grant failed', message: error instanceof Error ? error.message : 'Grant failed.' });
    } finally {
      setGranting(false);
      setGrantingLabel(null);
    }
  };

  const handleGrantBatch = async (items: GrantItemRef[], onComplete?: (remaining: GrantItemRef[]) => void) => {
    if (!selectedId) {
      setGrantResult({ tone: 'error', title: 'No character selected', message: 'Select a character before granting items.' });
      return;
    }
    if (items.length === 0) return;
    const online = String(selectedCharacter?.metadata?.online_status ?? '').toLowerCase() === 'online';
    setGrantConfirm({
      title: items.length === 1 ? 'Grant this item?' : `Grant ${items.length} items?`,
      items,
      message: `Recipient is ${online ? 'ONLINE — their next logout save may overwrite granted slots. ' : ''}Each row is written to the database. The character must fully log out and back in for the items to appear.`,
      run: async () => {
        const remaining = await executeGrantBatch(items.map(item => ({ ...item, requestId: item.requestId ?? crypto.randomUUID?.() })));
        onComplete?.(remaining);
      },
    });
  };

  const executeGrantBatch = async (items: GrantItemRef[]) => {
    if (!selectedId) return items;
    setGranting(true);
    setGrantingLabel(`${items.length} items`);
    setGrantResult(null);
    let granted = 0;
    const remaining: typeof items = [];
    const failures: string[] = [];
    for (const [index, item] of items.entries()) {
      setGrantingLabel(`Granting ${index + 1}/${items.length}: ${grantItemName(item.templateId)}`);
      try {
        const result = await apiClient.grantItem(selectedId, item.templateId, item.quantity, 0, item.requestId);
        if (result.inventory_status === 'unconfirmed') {
          failures.push(grantItemName(item.templateId) + ' was previously staged. Its inventory row can no longer be confirmed.');
          continue;
        }
        granted++;
      } catch (error) {
        remaining.push(item);
        failures.push(item.quantity + ' × ' + grantItemName(item.templateId) + ' (' + (error instanceof Error ? error.message : 'Grant failed.') + ')');
      }
    }
    if (granted === items.length) {
      setGrantResult({ tone: 'staged', title: `Staged ${granted} items`, message: `${granted} item rows written to the database.`, relogRequired: true });
    } else if (granted === 0 && remaining.length < items.length) {
      setGrantResult({ tone: 'error', title: 'Delivery unconfirmed', message: 'Check inventory before granting again. ' + failures.join(', ') });
    } else if (granted > 0) {
      setGrantResult({ tone: 'error', title: `Partial: ${granted}/${items.length}`, message: 'Check inventory before retrying. A connection failure can occur after a row was staged. ' + failures.join(', ') });
    } else {
      setGrantResult({ tone: 'error', title: 'All grants failed', message: 'Check inventory before retrying. ' + failures.join(', ') });
    }
    setGranting(false);
    setGrantingLabel(null);
    return remaining;
  };

  const handleGrantSolari = async (amount: number) => {
    if (!selectedId) {
      setGrantResult({ tone: 'error', title: 'No character selected', message: 'Select a character before granting Solari.' });
      return;
    }
    setGrantConfirm({
      title: `Grant ${amount.toLocaleString()} Solari?`,
      message: 'The wallet update is written to the database. The character must fully log out and back in for the new total to appear.',
      run: () => executeGrantSolari(amount),
    });
  };

  const executeGrantSolari = async (amount: number) => {
    if (!selectedId) return;
    setGranting(true);
    setGrantingLabel(`${amount} Solari`);
    setGrantResult(null);
    try {
      const result = await apiClient.grantSolari(selectedId, amount);
      setGrantResult({ tone: 'staged', title: `Staged ${result.solari_added} Solari`, message: `New total: ${result.new_total}.`, relogRequired: true });
    } catch (error) {
      setGrantResult({ tone: 'error', title: 'Grant failed', message: error instanceof Error ? error.message : 'Grant failed.' });
    } finally {
      setGranting(false);
      setGrantingLabel(null);
    }
  };

  const handleSetHealth = (hp: number) => {
    if (dirty) {
      toast('Save or reload the edited stats before changing health.', 'warning');
      return;
    }
    setGrantConfirm({
      title: 'Set maximum health to ' + hp + '?',
      message: 'The change takes effect after the next login.',
      run: () => executeSetHealth(hp),
    });
  };

  const executeSetHealth = async (hp: number) => {
    if (!selectedId) {
      setGrantResult({ tone: 'error', title: 'No character selected', message: 'Select a character before adjusting health.' });
      return;
    }
    setGranting(true);
    setGrantingLabel(`${hp} HP`);
    setGrantResult(null);
    try {
      const updated = await apiClient.setHealth(selectedId, hp);
      setSelectedCharacter(updated);
      setDraft(buildDraft(updated, schema.data?.stats ?? []));
      setGrantResult({ tone: 'success', title: 'Health updated', message: `Max health set to ${hp}. Relog to apply.` });
    } catch (error) {
      setGrantResult({ tone: 'error', title: 'Failed', message: error instanceof Error ? error.message : 'Failed.' });
    } finally {
      setGranting(false);
      setGrantingLabel(null);
    }
  };

  const handleTeleport = async (x?: number, y?: number, z?: number) => {
    if (!selectedId) return;
    const px = x ?? parseFloat(teleportX);
    const py = y ?? parseFloat(teleportY);
    const pz = z ?? parseFloat(teleportZ);
    if (isNaN(px) || isNaN(py) || isNaN(pz)) {
      setTeleportResult({ tone: 'error', message: 'Enter valid X, Y, Z coordinates.' });
      return;
    }
    setTeleporting(true);
    setTeleportResult(null);
    try {
      await apiClient.teleportCharacter(selectedId, px, py, pz);
      setTeleportResult({ tone: 'success', message: `Teleport set to (${px.toFixed(0)}, ${py.toFixed(0)}, ${pz.toFixed(0)}). Relog to move.` });
      setTeleportX(''); setTeleportY(''); setTeleportZ('');
      void handleReset();
    } catch (error) {
      setTeleportResult({ tone: 'error', message: error instanceof Error ? error.message : 'Teleport failed.' });
    } finally {
      setTeleporting(false);
    }
  };

  const [prevInvId, setPrevInvId] = useState(selectedId);
  if (selectedId !== prevInvId) {
    setPrevInvId(selectedId);
    setGrantResult(null);
    setTeleportResult(null);
  }

  return (
    <div className="space-y-section">
      <PageTitle title={inGrants ? 'Grant items' : 'Characters'} hint={inGrants ? undefined : 'Choose a character to inspect stats, manage inventory or grant items.'}>
        {inGrants && <button type="button" className="dune-button-muted" disabled={granting} onClick={() => {
          const back = () => { setSelection([]); setSearch(''); setGrantRecipient(null); };
          if (hasSelection) {
            setPendingConfirm({ title: 'Discard selection?', message: 'Discard the current item selection?', confirmLabel: 'Discard', variant: 'danger', run: back });
            return;
          }
          back();
        }}>Back to character</button>}
      </PageTitle>
      {!inGrants && <Readings items={[
        ['Roster', characters.data?.length],
        ['Editing', role === 'pending' || (!schema.data && !schema.error) ? 'Checking…' : mutationsEnabled ? 'Live' : 'Read only'],
        ['Editable stats', schema.data?.summary?.editableStats],
        ['Selected source', selectedCharacter ? selectedSource : '—'],
      ]} />}
      {edit && (schema.data || schema.error) && !canReviewGrants ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-panel py-4 text-sm text-amber-800 dark:text-amber-100">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-300" />
            <div>
              <p className="font-semibold">{schema.error ? 'Couldn’t verify editing access' : 'Character editing is off'}</p>
              {schema.error ? (
                <button type="button" className="min-h-11 underline" onClick={() => void schema.refetch()}>Retry access check</button>
              ) : (
                <p className="mt-1">You can inspect characters. The server administrator must enable editing before you can save changes or grant items.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <section className="grid grid-cols-1 items-start gap-section xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className={cn("glass-panel overflow-hidden xl:sticky xl:top-24", inGrants && "hidden xl:block")}>
          <div className="border-b border-th-border-m/80 p-panel">
            <h2 id="choose-recipient" className="scroll-mt-40 text-xl font-semibold">
              {choosingRecipient ? 'Choose a grant recipient' : 'Character roster'}
            </h2>
            <label className="relative mt-4 block">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-th-text-m" />
              <input
                className="dune-input pl-11"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Filter characters"
                placeholder="Search roster"
                aria-describedby="roster-search-hint"
              />
            </label>
            <p id="roster-search-hint" className="mt-2 text-xs text-th-text-m">Search by name, clan, house or ID.</p>
          </div>

          {characters.error ? <p className="px-panel pt-panel text-sm text-red-800 dark:text-red-300">{characters.error.message}</p> : null}

          <div className="max-h-[45vh] xl:max-h-[min(60vh,720px)] space-y-2 overflow-y-auto p-panel">
            {characters.loading && (characters.data ?? []).length === 0 ? (
              <div className="flex items-center justify-center gap-3 rounded-xl border border-th-border-m/80 bg-th-bg/30 px-panel py-7 sm:py-9 text-th-text-m">
                <Loader2 className="h-5 w-5 animate-spin" /> Loading characters…
              </div>
            ) : null}

            {isEmpty && !characters.loading && !characters.error ? (
              <div className="flex min-h-40 flex-col items-center justify-center gap-4 rounded-xl border border-th-border-m/80 bg-th-bg/30 p-8 text-center">
                <UserCog className="h-10 w-10 text-th-accent" />
                <div>
                  <h3 className="text-xl font-semibold text-th-text">No characters discovered</h3>
                  <p className="mt-2 max-w-sm text-sm text-th-text-m">The dashboard could not read the game schema yet. Once character tables are exposed, this panel will automatically populate.</p>
                </div>
              </div>
            ) : null}

            {!isEmpty && filteredCharacters.length === 0 ? (
              <div className="rounded-xl border border-th-border-m/80 bg-th-bg/30 px-panel py-7 sm:py-9 text-center text-th-text-m">No characters matched your filter.</div>
            ) : null}

            {filteredCharacters.map((character) => {
              const statCount = Object.values(character.stats ?? {}).filter((value) => value !== null && value !== undefined).length;
              const active = character.id === selectedId;
              return (
                <button
                  key={character.id}
                  type="button"
                  onClick={() => choose(character.id)}
                  aria-pressed={active}
                  className={cn(
                    'w-full rounded-xl border p-3 text-left transition-[color,background-color,border-color,box-shadow] dune-focus',
                    active
                      ? 'border-th-accent/60 bg-th-accent/10'
                      : 'border-th-border-m/80 bg-th-bg/30 hover:border-th-border hover:bg-th-surface-s/60',
                  )}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-base font-semibold text-th-text">{character.name}</p>
                      <p className="mt-1 break-all text-xs text-th-text-m">
                        {character.metadata?.platform ? `${String(character.metadata.platform)} · ` : ''}
                        {character.id}
                      </p>
                    </div>
                    <span className={cn('shrink-0 rounded-full border px-3 py-1 text-xs font-medium', character.source === 'mock' ? 'border-sky-500/20 bg-sky-500/10 text-sky-800 dark:text-sky-200' : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200')}>
                      {character.source}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-th-text-m">
                    <span className="rounded-full border border-th-border px-3 py-1">{statCount} mapped stats</span>
                    {character.metadata?.house ? <span className="rounded-full border border-th-border px-3 py-1">{String(character.metadata.house)}</span> : null}
                    {character.metadata?.clan ? <span className="rounded-full border border-th-border px-3 py-1">{String(character.metadata.clan)}</span> : null}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0 space-y-section">
          <div hidden={inGrants || choosingRecipient || (isEmpty && !selectedId)} className="glass-panel p-panel">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="inline-flex items-center gap-2 text-2xl font-semibold text-th-text"><UserCog className="h-6 w-6 text-th-accent" /> {selectedCharacter?.name ?? 'No character selected'}</h2>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-th-text-m">
                  {selectedCharacter?.id ? <span className="max-w-full break-all rounded-full border border-th-border px-3 py-1 tracking-wide">{selectedCharacter.id}</span> : null}
                  {selectedCharacter?.table ? <span className="rounded-full border border-th-border px-3 py-1">{selectedCharacter.table}</span> : null}
                  {selectedCharacter?.lastUpdated ? <span className="rounded-full border border-th-border px-3 py-1">Updated {new Date(selectedCharacter.lastUpdated).toLocaleString()}</span> : null}
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                {canReviewGrants && selectedCharacter?.id === selectedId && (
                  <button type="button" className="dune-button-muted gap-2" disabled={saving || granting}
                    onClick={() => setGrantRecipient(selectedId)}>
                    <Package className="size-4" aria-hidden />Grant items
                  </button>
                )}
                <button type="button" className="dune-button-muted" onClick={() => {
                  if (!dirty) { void handleReset(); return; }
                  setPendingConfirm({ title: 'Reload character?', message: 'Discard unsaved character changes?', confirmLabel: 'Reload', variant: 'danger', run: () => void handleReset() });
                }} disabled={!selectedId || loadingCharacter}>
                  <RefreshCcw className="mr-2 h-4 w-4" /> Reload
                </button>
                <button type="button" className="dune-button" onClick={() => void handleSave()} disabled={!selectedId || saving || granting || loadingCharacter || !mutationsEnabled}>
                  <Save className="mr-2 h-4 w-4" /> {saving ? 'Saving\u2026' : 'Save changes'}
                </button>
              </div>
            </div>

            {characterError ? <p className="mt-4 text-sm text-red-800 dark:text-red-300">{characterError}</p> : null}
            {saveState ? (
              <div className={cn('mt-4 rounded-2xl border px-4 py-3 text-sm', saveState.tone === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200')}>
                {saveState.message}
              </div>
            ) : null}

            {selectedCharacter && <CharacterContext key={selectedCharacter.id} current={selectedCharacter} roster={characters.data ?? []} />}
            {!selectedCharacter ? (
              <div className="mt-6 flex min-h-40 flex-col items-center justify-center gap-4 rounded-xl border border-dashed border-th-border/80 bg-th-bg/25 p-8 text-center text-th-text-m">
                <UserCog className="h-10 w-10 text-th-accent" />
                <div>
                  <h3 className="text-xl font-semibold text-th-text">Select a Character</h3>
                  <p className="mt-2 max-w-md text-sm text-th-text-m">Choose a roster entry to inspect the discovered stat mapping and prepare edits.</p>
                </div>
              </div>
            ) : (
              <>
                <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2">
                  {availableCategories.map((category) => {
                    const meta = categoryMeta[category];
                    const Icon = meta.icon;
                    const isActive = category === activeCategory;
                    return (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setActiveCategory(category)}
                        aria-pressed={isActive}
                        className="dune-button-muted min-w-0 gap-2 px-2 aria-pressed:bg-th-accent/10 aria-pressed:text-th-accent aria-pressed:border-th-accent"
                      >
                        <Icon aria-hidden className="size-4" />
                        {meta.label}
                        <span className="tabular-nums text-xs">({fieldsByCategory[category].length})</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-section border-t border-th-border-m pt-panel">
                  <div className="flex items-center gap-3">
                    {(() => {
                      const Icon = categoryMeta[activeCategory].icon;
                      return <Icon className="h-5 w-5 text-amber-600 dark:text-amber-300" />;
                    })()}
                    <div>
                      <h3 className="font-semibold text-th-text">{categoryMeta[activeCategory].label}</h3>
                      <p className="text-sm text-th-text-m">{categoryMeta[activeCategory].description}</p>
                    </div>
                  </div>

                  <div className="mt-5 grid gap-4 md:grid-cols-2">
                    {activeFields.map((field) => (
                      <label key={field.key} className="block rounded-2xl border border-th-border-m/80 bg-th-surface-s/60 p-4">
                        <span className="block text-sm font-medium text-th-text">{field.label}</span>
                        <span className="mt-1 block break-all text-xs tracking-wide text-th-text-m">{field.key}</span>
                        <input
                          className="dune-input mt-3"
                          type={field.type === 'number' ? 'number' : 'text'}
                          disabled={!mutationsEnabled || loadingCharacter || saving || granting}
                          value={draft[field.key] ?? ''}
                          onChange={(event) => setDraft((current) => ({ ...current, [field.key]: event.target.value }))}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          <details hidden={inGrants || choosingRecipient} className="glass-panel p-panel">
            <summary className="dune-focus cursor-pointer font-semibold">Editable stats by category</summary>
            <div className="mt-5 grid gap-3 md:grid-cols-2">
              {availableCategories.map((category) => {
                const meta = categoryMeta[category];
                const Icon = meta.icon;
                return (
                  <div key={category} className="rounded-xl border border-th-border-m/80 bg-th-bg/30 p-4">
                    <div className="flex items-center gap-3">
                      <div className="rounded-2xl bg-amber-500/15 p-3 text-amber-600 dark:text-amber-300">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="font-semibold text-th-text">{meta.label}</p>
                        <p className="text-sm text-th-text-m">{fieldsByCategory[category]?.length ?? 0} available inputs</p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {(fieldsByCategory[category] ?? []).map((field) => (
                        <span key={field.key} className="rounded-full border border-th-border px-3 py-1 text-xs text-th-text-s">
                          {field.label}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </details>

          {inGrants && loadingCharacter && <p role="status" className="glass-panel p-panel">Loading recipient…</p>}
          {selectedCharacter && selectedCharacter.id === selectedId && canReviewGrants ? (
            <div id="grant-items" className="glass-panel scroll-mt-32 p-panel xl:scroll-mt-24">
              {inGrants && <label className="mb-4 block text-sm font-medium xl:hidden">Recipient
                <select className="dune-input mt-1" value={selectedId ?? ''} disabled={granting || saving} onChange={event => choose(event.target.value)}>
                  {(characters.data ?? []).map(c => <option key={c.id} value={c.id}>{c.name} · {c.id}</option>)}
                </select>
              </label>}
              <div className="flex items-center gap-3">
                <div className="shrink-0 rounded-xl bg-th-accent/10 p-3 text-th-accent">
                  <Package className="size-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold text-th-text">Grant items and resources</h2>
                  <p className="mt-1 text-sm text-th-text-m [overflow-wrap:anywhere]">Recipient · {selectedCharacter.name}</p>
                  {previewOnly && <p className="mt-1 text-sm text-th-accent">Preview only. Inventory won’t change.</p>}
                </div>
              </div>

              {granting && grantingLabel ? (
                <div className="mt-4 flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200" aria-live="polite">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Granting {grantingLabel}…
                </div>
              ) : null}

              {grantResult ? (
                <div id="grant-result" tabIndex={-1} className={cn('mt-4 scroll-mt-36 rounded-2xl border px-4 py-3 text-sm wrap-anywhere',
                  grantResult.tone === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                  : grantResult.tone === 'staged' ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                  : 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200')}
                  aria-live="polite"
                >
                  <div className="flex items-start gap-2">
                    {grantResult.tone === 'staged' ? <Server className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : grantResult.tone === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                    <div className="min-w-0">
                      <p className="font-semibold">{grantResult.title}</p>
                      {grantResult.message ? <p className="mt-0.5 whitespace-pre-line text-xs opacity-90">{grantResult.message}</p> : null}
                    </div>
                  </div>
                  {grantResult.relogRequired ? (
                    <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                      <p className="text-xs font-semibold">Relog to load the item</p>
                      <p className="mt-1 text-xs opacity-90">
                        Try waiting at the main menu for 60 seconds before rejoining. A quick reconnect can reuse the old inventory. Check in-game before sending again.
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <GrantCatalog key={selectedId} recipient={selectedCharacter.name} queue={selection} update={setSelection}
                categories={(
                  <div role="group" aria-label="Grant categories" className="grid grid-cols-2 gap-2 min-[365px]:grid-cols-3 sm:flex sm:flex-wrap">
                    {grantCategories.map(({ id, label, icon: Icon }) => (
                      <button key={id} type="button" aria-pressed={activeGrantCat === id}
                        aria-controls="grant-presets" onClick={() => setActiveGrantCat(id)}
                        className="dune-button-muted min-w-0 gap-1.5 px-2 text-xs max-[365px]:last:odd:col-span-2 aria-pressed:border-th-accent aria-pressed:bg-th-accent/10 aria-pressed:text-th-accent">
                        <Icon aria-hidden="true" className="size-4 shrink-0" />
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                category={activeGrantCat}
                granting={granting}
                onGrantItem={(id, qty) => void handleGrantItem(id, qty)}
                onGrantBatch={handleGrantBatch}
                onGrantSolari={(amount) => void handleGrantSolari(amount)}
                onSetHealth={(hp) => void handleSetHealth(hp)}
              />

              <div className="mt-section border-t border-th-border-m pt-panel">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Backpack className="h-5 w-5 text-th-accent" />
                    <div>
                      <p className="text-sm font-semibold text-th-text">Current Inventory</p>
                      <p className="text-xs text-th-text-m">{selectedCharacter.name}&apos;s items</p>
                    </div>
                  </div>
                  <button type="button" className="dune-button-muted text-xs" onClick={() => void loadInventory()} disabled={refreshingInventory}>
                    <RefreshCcw className={cn('mr-1.5 h-3.5 w-3.5', refreshingInventory && 'motion-safe:animate-spin')} /> Refresh
                  </button>
                </div>
                <p className="mt-2 text-xs text-th-text-m italic">
                  Reads from the last database save. Items consumed, dropped, or moved in-game may still appear until the game server saves again (on logout or periodic save).
                </p>
                <ApiError compact className="mt-3" error={inventoryError}
                  title={inventoryData ? 'Refresh failed. Showing the last saved inventory' : 'Inventory unavailable'} />
                {inventoryData && !Object.values(inventoryData).some(items => items.length) ? (
                  <p role="status" className="mt-4 text-sm text-th-text-s">No saved items.</p>
                ) : inventoryData ? (
                  <div className="mt-4 space-y-4">
                    {Object.entries(inventoryData)
                      .filter(([invName]) => ['backpack', 'equipment', 'hotbar'].includes(invName))
                      .map(([invName, items]) => (
                      <div key={invName}>
                        <p className="text-xs font-semibold tracking-wide text-th-text-m">{invName} ({items.length} {items.length === 1 ? 'item' : 'items'})</p>
                        <WindowedItems items={items} label={invName} className="mt-2 flex flex-wrap gap-2" render={(item, i) => (
                            <button type="button"
                              key={`${item.template_id}-${i}`}
                              className="dune-focus min-h-11 max-w-full rounded-lg border border-th-border px-3 py-1 text-left text-xs [overflow-wrap:anywhere] text-th-text-s hover:border-amber-500/40 hover:bg-amber-500/10 transition-colors"
                              title={`Slot ${item.position_index}, Quality ${item.quality_level}`}
                              disabled={granting}
                              onClick={() => void handleGrantItem(item.template_id, 1)}
                            >
                              <span className="block">{grantItemName(item.template_id)}</span>
                              <span className="block text-[11px] text-th-text-m">{item.template_id} ×{item.stack_size}</span>
                            </button>
                          )} />
                      </div>
                    ))}
                    {Object.entries(inventoryData).some(([invName]) => !['backpack', 'equipment', 'hotbar'].includes(invName)) && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-th-text-m hover:text-th-text">Other inventories (emotes, quest, etc.)</summary>
                        <div className="mt-2 space-y-3">
                          {Object.entries(inventoryData)
                            .filter(([invName]) => !['backpack', 'equipment', 'hotbar'].includes(invName))
                            .map(([invName, items]) => (
                            <div key={invName}>
                              <p className="text-xs font-semibold tracking-wide text-th-text-m">{invName} ({items.length} {items.length === 1 ? 'item' : 'items'})</p>
                              <WindowedItems items={items} label={invName} className="mt-1 flex flex-wrap gap-2" render={(item, i) => (
                                  <span key={`${item.template_id}-${i}`} className="rounded-full border border-th-border/50 px-2 py-0.5 text-xs text-th-text-m" title={item.template_id}>
                                    {grantItemName(item.template_id)} ×{item.stack_size}
                                  </span>
                                )} />
                            </div>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                ) : loadingInventory ? (
                  <div className="mt-4 flex items-center gap-2 text-sm text-th-text-m">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading inventory…
                  </div>
                ) : null}
              </div>

              {mutationsEnabled && <div className="mt-section border-t border-th-border-m pt-panel">
                <div className="flex items-center gap-3">
                  <MapPin className="h-5 w-5 text-th-accent" />
                  <div>
                    <p className="text-sm font-semibold text-th-text">Teleport</p>
                    <p className="text-xs text-th-text-m">
                      Move {selectedCharacter.name} to any coordinates.
                      {selectedCharacter.metadata?.position ? (() => { const p = selectedCharacter.metadata.position as {x: number; y: number; z: number}; return ` Current: (${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)})`; })() : ''}
                    </p>
                  </div>
                </div>

                <div className="mt-4">
                  <p className="text-xs font-semibold text-th-text mb-2">Quick Teleport</p>
                  <div className="grid gap-2 grid-cols-2 md:grid-cols-3">
                    <button type="button" className="dune-button-muted text-xs" disabled={teleporting} onClick={() => void handleTeleport(157100, 315000, 662)}>
                      <MapPin className="mr-1.5 h-3.5 w-3.5" /> Spawn Point
                    </button>
                    <button type="button" className="dune-button-muted text-xs" disabled={teleporting} onClick={() => void handleTeleport(230651, 224403, 1006)}>
                      <MapPin className="mr-1.5 h-3.5 w-3.5" /> Hagga Basin Center
                    </button>
                    {(characters.data ?? []).filter(c => c.id !== selectedId && c.metadata?.position).map(c => {
                      const pos = c.metadata!.position as {x: number; y: number; z: number};
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className="dune-button-muted text-xs"
                          disabled={teleporting}
                          onClick={() => void handleTeleport(pos.x, pos.y, pos.z)}
                        >
                          <MapPin className="mr-1.5 h-3.5 w-3.5" /> To {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4">
                  <p className="text-xs font-semibold text-th-text mb-2">Custom Coordinates</p>
                  <div className="grid gap-3 grid-cols-[1fr_1fr_1fr_auto]">
                    <input className="dune-input" type="number" placeholder="X" aria-label="Teleport X" value={teleportX} onChange={(e) => setTeleportX(e.target.value)} disabled={teleporting} />
                    <input className="dune-input" type="number" placeholder="Y" aria-label="Teleport Y" value={teleportY} onChange={(e) => setTeleportY(e.target.value)} disabled={teleporting} />
                    <input className="dune-input" type="number" placeholder="Z" aria-label="Teleport Z" value={teleportZ} onChange={(e) => setTeleportZ(e.target.value)} disabled={teleporting} />
                    <button type="button" className="dune-button" disabled={teleporting || !teleportX || !teleportY || !teleportZ} onClick={() => void handleTeleport()}>
                      {teleporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MapPin className="mr-2 h-4 w-4" />}
                      Teleport
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-th-text-m">Player must relog for teleport to take effect. Rotation is preserved.</p>
                  {teleportResult ? (
                    <div className={cn('mt-3 rounded-2xl border px-4 py-3 text-sm', teleportResult.tone === 'success' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200' : 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200')}>
                      {teleportResult.message}
                    </div>
                  ) : null}
                </div>
              </div>}
            </div>
          ) : null}
        </div>
      </section>
      <ConfirmDialog
        open={!!grantConfirm}
        title={grantConfirm?.title ?? ''}
        message={'Recipient · ' + selectedCharacter?.name + ' (' + selectedId + ') — ' + (previewOnly ? 'Preview only. No changes will be sent.' : grantConfirm?.message ?? '')}
        confirmLabel={previewOnly ? 'Close preview' : 'Grant'}
        onCancel={() => setGrantConfirm(null)}
        onConfirm={() => {
          const run = grantConfirm?.run;
          setGrantConfirm(null);
          if (mutationsEnabled && run) void run();
        }}
      >
        {grantConfirm?.items && <ul aria-label="Items to grant" className="max-h-[35dvh] divide-y divide-th-border overflow-y-auto text-sm">
          {grantConfirm.items.map(({ templateId, quantity }, index) => (
            <li key={index} className="flex gap-2 py-2">
              <span className="shrink-0 font-semibold tabular-nums text-th-accent">{quantity} × </span>
              <span className="min-w-0 wrap-anywhere">
                <span className="block font-medium">{grantItemName(templateId)}</span>
                <span className="block text-xs text-th-text-m">{templateId}</span>
              </span>
            </li>
          ))}
        </ul>}
      </ConfirmDialog>
      <ConfirmDialog
        open={!!pendingConfirm}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel}
        variant={pendingConfirm?.variant}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const run = pendingConfirm?.run;
          setPendingConfirm(null);
          run?.();
        }}
      />
    </div>
  );
}
