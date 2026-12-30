'use client';

// ZP-1668: what Vyra has told the owner, and the number where Vyra may write. Opening the screen makes the messages seen.
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/Toast';
import { Field, send } from '@/components/websites-ui';
import type { OwnerMessageRow } from '@/lib/plans/stages';
import { dayText } from '@/lib/plans/words';

const FIRST = 3;

export function Messages({ messages, phone: saved, contact }: { messages: OwnerMessageRow[]; phone: string | null; contact: string | null }) {
  const toast = useToast();
  const [all, setAll] = useState(false);
  const [phone, setPhone] = useState(saved);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const card = useRef<HTMLElement>(null);
  const newest = Math.max(0, ...messages.filter((m) => !m.seen).map((m) => m.id));

  useEffect(() => { if (newest) void send('/api/business/messages', 'POST', { seen: newest }); }, [newest]);
  useEffect(() => { if (window.location.hash === '#messages') card.current?.scrollIntoView(); }, []);

  const save = async () => {
    setSaving(true);
    const r = await send<{ phone: string | null }>('/api/business/messages', 'POST', { phone: draft ?? '' });
    setSaving(false);
    if (!r.ok) return setError(r.data.error || 'Could not save. Try again.');
    setPhone(r.data.phone);
    setDraft(null);
    setError('');
    toast.success(r.data.phone ? 'Number saved' : 'Number removed');
  };

  return (
    <section ref={card} id="messages" className="card flex scroll-mt-20 flex-col gap-3" aria-label="Messages from Vyra" data-testid="messages">
      <h2 className="m-0 text-base font-semibold text-slate-900">Messages from Vyra</h2>
      {messages.length === 0 && <p className="m-0 text-sm text-slate-700">No messages yet. We write here about payments, your trial and your plan.</p>}
      {messages.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {messages.slice(0, all ? undefined : FIRST).map((m) => (
            <li key={m.id} className="border-t border-slate-200 pt-3" data-testid="message">
              <p className="m-0 text-sm font-semibold text-slate-900">{m.title}{!m.seen && <span className="badge ml-2 bg-amber-100 text-amber-900">New</span>}</p>
              <p className="m-0 mt-0.5 text-sm text-slate-800">{m.text}</p>
              <p className="m-0 mt-0.5 text-xs text-slate-600">{dayText(m.day)}</p>
            </li>
          ))}
        </ul>
      )}
      {!all && messages.length > FIRST && <button type="button" className="link-btn self-start" onClick={() => setAll(true)}>Show older messages</button>}
      <div className="flex flex-col gap-2 border-t border-slate-200 pt-3">
        {draft === null ? (
          <>
            <p className="m-0 text-sm text-slate-800">{phone ? <>Vyra can also write to you on WhatsApp at <strong className="whitespace-nowrap">{phone}</strong>.</> : 'Vyra can also write to you on WhatsApp, so you do not miss a payment day.'}</p>
            <button type="button" className={phone ? 'link-btn self-start' : 'btn btn-secondary min-h-12 w-full'} onClick={() => setDraft(phone ?? '')} data-testid="phone-change">{phone ? 'Change the number' : 'Add your WhatsApp number'}</button>
          </>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <Field id="owner-phone" label="Your WhatsApp number" hint={`Only for messages about your plan and your shop. Customers never see it.${phone ? ' Leave it empty to remove it.' : ''}`} error={error}>
              <input id="owner-phone" aria-labelledby="owner-phone-label" type="tel" inputMode="tel" autoComplete="tel" className="input min-h-12" placeholder="077 123 4567" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn btn-secondary min-h-12" onClick={() => { setDraft(null); setError(''); }} disabled={saving}>Cancel</button>
              <button type="submit" className="btn btn-primary min-h-12" disabled={saving || (!phone && !draft.trim())}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        )}
        {contact && <p className="m-0 text-xs text-slate-600">Real messages from Vyra come from +{contact}. We never ask for your password.</p>}
      </div>
    </section>
  );
}
