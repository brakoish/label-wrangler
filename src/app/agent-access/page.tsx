'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { PageTitle } from '@/components/PageTitle';
import { PageHeader } from '@/components/ui/PageHeader';
import { confirmDialog, toast } from '@/components/ui/feedback';

interface Key { id: string; name: string; keyPrefix: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null; owner: string }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : 'Never');

/**
 * Agent access: keys that let an agent (a Claude connector) look up products
 * and designs and make runs. A key can't print, edit or delete anything.
 */
export default function AgentAccessPage() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('Claude label runs');
  const [made, setMade] = useState<{ name: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch('/api/agent-keys', { cache: 'no-store' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res?.ok) { setError(data?.error || 'Couldn’t load agent keys.'); setKeys([]); return; }
    setError(''); setKeys(data.keys);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true);
    const res = await fetch('/api/agent-keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setBusy(false);
    if (!res?.ok) { toast(data?.error || 'Couldn’t make the key.', 'error'); return; }
    setMade({ name, key: data.key });
    void load();
  }
  async function revoke(key: Key) {
    if (!(await confirmDialog({ title: `Revoke “${key.name}”?`, body: 'Anything using this key stops working at once. This can’t be undone.', confirmLabel: 'Revoke', danger: true }))) return;
    const res = await fetch(`/api/agent-keys/${key.id}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) { toast('Couldn’t revoke the key.', 'error'); return; }
    toast('Key revoked'); void load();
  }
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <AppShell>
      <PageTitle title="Agent access" />
      <div className="page-container space-y-6">
        <PageHeader title="Agent access" subtitle="Keys that let an agent look up products and designs and queue runs. A key can’t print, edit or delete anything." />
        {error && <p className="text-sm text-red-400" role="alert">{error}</p>}

        {made ? (
          <section className="card p-4 space-y-3" aria-live="polite">
            <h2 className="font-medium text-zinc-100">Copy “{made.name}” now</h2>
            <p className="text-sm text-zinc-400">This is the only time the key is shown. Keep it somewhere private, like a password manager.</p>
            <code className="block break-all rounded bg-zinc-900 p-3 text-sm text-zinc-100 select-all">{made.key}</code>
            <p className="text-sm text-zinc-400">Connector address (the key is part of it, so keep this private too):</p>
            <code className="block break-all rounded bg-zinc-900 p-3 text-sm text-zinc-100 select-all">{`${origin}/api/mcp/${made.key}`}</code>
            <p className="text-sm text-zinc-400">Or use {`${origin}/api/mcp`} with the header Authorization: Bearer and the key.</p>
            <div className="flex gap-2">
              <button className="btn btn-secondary" onClick={() => { void navigator.clipboard?.writeText(made.key).then(() => toast('Key copied')); }}>Copy key</button>
              <button className="btn btn-secondary" onClick={() => { void navigator.clipboard?.writeText(`${origin}/api/mcp/${made.key}`).then(() => toast('Address copied')); }}>Copy address</button>
              <button className="btn btn-ghost" onClick={() => setMade(null)}>Done</button>
            </div>
          </section>
        ) : (
          <section className="card p-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex-1 text-sm text-zinc-300">
              Key name
              <input className="field mt-1 w-full" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
            <button className="btn btn-primary" disabled={busy || !name.trim()} onClick={create}>Make a key</button>
          </section>
        )}

        <section className="space-y-2">
          <h2 className="font-medium text-zinc-100">Keys</h2>
          {keys === null ? <p className="text-sm text-zinc-400">Loading…</p> : keys.length === 0 ? <p className="text-sm text-zinc-400">No keys yet.</p> : (
            <ul className="space-y-2">
              {keys.map((key) => (
                <li key={key.id} className="card p-3 flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-zinc-100">{key.name} <span className="text-zinc-500 text-sm">{key.keyPrefix}…</span></p>
                    <p className="text-xs text-zinc-400">Made {when(key.createdAt)} by {key.owner} · Last used {when(key.lastUsedAt)}{key.revokedAt ? ` · Revoked ${when(key.revokedAt)}` : ''}</p>
                  </div>
                  {!key.revokedAt && <button className="btn btn-danger-ghost btn-sm" onClick={() => revoke(key)}>Revoke</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppShell>
  );
}
