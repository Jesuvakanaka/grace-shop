'use client';
// ZP-1128 (MM-12): the owner's follow-ups. Reminders to get in touch yourself; nothing here sends anything.
// Not a tab (the tab strip is long): reached from the card on Overview.
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Card, ErrorNote } from '@/components/marketing/parts';
import { mk } from '@/components/marketing/api';
import { FollowUpLine, type FollowUpItem } from '@/components/marketing/follow-ups';
import { LiveMessage } from '@/components/LiveMessage';

const VIEWS = [['due', 'Due'], ['later', 'Later'], ['done', 'Done']] as const;
interface ContactHit { id: number; name: string | null }

export default function FollowUpsPage() {
  const [view, setView] = useState<'due' | 'later' | 'done'>('due');
  const [items, setItems] = useState<FollowUpItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // the one setting: check in after a sale
  const [st, setSt] = useState<{ on: boolean; days: string; revision?: number; summary: string }>({ on: true, days: '7', summary: '' });
  const [stErr, setStErr] = useState<string | null>(null);
  // add one
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<ContactHit[]>([]);
  const [add, setAdd] = useState({ contactId: '', dueAt: '', note: '' });
  const [addErr, setAddErr] = useState<string | null>(null);

  const load = useCallback(() => {
    mk<{ items: FollowUpItem[] }>(`/api/marketing/follow-ups?view=${view}`).then((d) => { setItems(d.items); setError(null); }).catch((e) => setError(e instanceof Error ? e.message : 'Could not load.'));
  }, [view]);
  useEffect(() => { load(); }, [load]);
  const loadSettings = useCallback(() => {
    mk<{ settings: { followUpAfterSaleEnabled: boolean; followUpAfterSaleDays: number; revision: number } }>('/api/marketing/settings').then((d) => {
      const s = d.settings;
      setSt({ on: s.followUpAfterSaleEnabled, days: String(s.followUpAfterSaleDays), revision: s.revision, summary: s.followUpAfterSaleEnabled ? `On, ${s.followUpAfterSaleDays} ${s.followUpAfterSaleDays === 1 ? 'day' : 'days'} after a sale` : 'Off' });
    }).catch(() => {});
  }, []);
  useEffect(() => { loadSettings(); }, [loadSettings]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => {
      mk<{ contacts: ContactHit[] }>(`/api/marketing/contacts?q=${encodeURIComponent(q.trim())}`).then((d) => setHits(d.contacts.slice(0, 8))).catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const close = async (it: FollowUpItem, action: 'done' | 'skip') => {
    setBusy(true); setError(null);
    try {
      await mk(`/api/marketing/follow-ups/${it.id}`, { method: 'POST', body: { action } });
      setNote(action === 'done' ? 'Marked as done.' : 'Marked as not needed.');
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    setBusy(false);
  };
  const saveSetting = async () => {
    setStErr(null);
    try {
      await mk('/api/marketing/settings', { method: 'PUT', body: { followUpAfterSaleEnabled: st.on, followUpAfterSaleDays: Number(st.days), revision: st.revision } });
      loadSettings();
      setNote('Saved.');
    } catch (e) { setStErr(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const addOne = async (e: React.FormEvent) => {
    e.preventDefault(); setAddErr(null);
    if (!add.contactId) { setAddErr('Choose the person to get in touch with.'); return; }
    if (!add.dueAt) { setAddErr('Choose when to get in touch.'); return; }
    try {
      await mk('/api/marketing/follow-ups', { method: 'POST', body: { contactId: Number(add.contactId), dueAt: new Date(`${add.dueAt}T08:00:00+02:00`).toISOString(), note: add.note } });
      setAdd({ contactId: '', dueAt: '', note: '' }); setQ(''); setHits([]);
      setNote('Follow-up added.');
      load();
    } catch (err) { setAddErr(err instanceof Error ? err.message : 'Could not add.'); }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-slate-900">Follow-ups</h1>
        <p className="text-sm text-slate-600">Reminders to get in touch yourself. Nothing here sends a message.</p>
      </div>
      <ErrorNote message={error} />
      <LiveMessage tone="done" className="rounded-lg border border-brand-olive-200 bg-brand-olive-50 px-4 py-2 text-sm text-brand-olive-700" data-testid="followup-note">{note}</LiveMessage>

      <div className="flex gap-2" role="group" aria-label="Show">
        {VIEWS.map(([v, l]) => (
          <button key={v} type="button" className={`btn min-h-11 ${view === v ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={view === v} onClick={() => setView(v)} data-testid={`followup-view-${v}`}>{l}</button>
        ))}
      </div>

      <Card>
        {items === null ? <p className="text-sm text-slate-600">Loading…</p> : items.length === 0 ? (
          <p className="text-sm text-slate-600" data-testid="followup-empty">{view === 'due' ? 'Nothing is due.' : view === 'later' ? 'Nothing coming up.' : 'Nothing done yet.'}</p>
        ) : (
          <ul className="divide-y divide-slate-100" data-testid="followup-list">
            {items.map((it) => <FollowUpLine key={it.key} it={it} busy={busy} onClose={close} />)}
          </ul>
        )}
      </Card>

      <Card>
        <details className="group" data-testid="followup-add">
          <summary className="flex min-h-12 cursor-pointer items-center gap-3"><span aria-hidden="true" className="text-slate-600 transition-transform group-open:rotate-90">▸</span><span className="font-medium">Add a follow-up</span></summary>
          <form onSubmit={addOne} className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="fu-find">Person</label>
              <input id="fu-find" className="input" type="search" placeholder="Type a name, phone or email" value={q} onChange={(e) => { setQ(e.target.value); setAdd({ ...add, contactId: '' }); }} data-testid="followup-find" />
              {q.trim().length >= 2 && hits.length ? (
                <select className="select mt-2" aria-label="Choose the person" value={add.contactId} onChange={(e) => setAdd({ ...add, contactId: e.target.value })} data-testid="followup-person">
                  <option value="">Choose…</option>
                  {hits.map((h) => <option key={h.id} value={h.id}>{h.name ?? 'No name saved'}</option>)}
                </select>
              ) : null}
            </div>
            <div><label className="label" htmlFor="fu-due">When</label><input id="fu-due" className="input" type="date" value={add.dueAt} onChange={(e) => setAdd({ ...add, dueAt: e.target.value })} data-testid="followup-due" /></div>
            <div><label className="label" htmlFor="fu-note">Short note (optional)</label><input id="fu-note" className="input" maxLength={200} value={add.note} onChange={(e) => setAdd({ ...add, note: e.target.value })} data-testid="followup-text" /></div>
            <LiveMessage tone="error" className="sm:col-span-2 rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="followup-add-error">{addErr}</LiveMessage>
            <div className="sm:col-span-2"><button type="submit" className="btn btn-primary" data-testid="followup-add-save">Add follow-up</button></div>
          </form>
        </details>
      </Card>

      <Card>
        <details className="group" data-testid="followup-setting">
          <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1"><span aria-hidden="true" className="text-slate-600 transition-transform group-open:rotate-90">▸</span><span className="font-medium">After a sale</span><span className="text-sm text-slate-600" data-testid="followup-setting-summary">{st.summary}</span></summary>
          <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
            <p className="text-xs text-slate-600">When a sale links to a contact, a reminder to check in with them appears here. Suggested: on, 7 days after the sale. Only recent sales are used, so turning it on does not fill the list with old ones.</p>
            <label className="flex items-center gap-3 min-h-12"><input type="checkbox" className="h-6 w-6" checked={st.on} onChange={(e) => setSt({ ...st, on: e.target.checked })} data-testid="followup-setting-on" /><span>Remind me to check in after a sale</span></label>
            <div><label className="label" htmlFor="fu-days">Days after the sale</label><input id="fu-days" className="input max-w-32" type="number" min={1} max={60} value={st.days} disabled={!st.on} onChange={(e) => setSt({ ...st, days: e.target.value })} data-testid="followup-setting-days" /></div>
            <LiveMessage tone="error" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{stErr}</LiveMessage>
            <button type="button" className="btn btn-secondary" onClick={saveSetting} data-testid="followup-setting-save">Save</button>
          </div>
        </details>
      </Card>

      <p className="text-sm"><Link href="/marketing" className="link-btn">Back to Overview</Link></p>
    </div>
  );
}
