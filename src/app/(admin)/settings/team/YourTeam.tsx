'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { useBrand } from '@/components/BrandProvider';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { LiveMessage } from '@/components/LiveMessage';
import { useToast } from '@/components/Toast';
import { Field, send } from '@/components/websites-ui';
import { roleName, TEAM_ROLES, type TeamRole } from '@/lib/access';
import type { OpenInvite, Person, Team } from '@/lib/team/service';

type SentLink = { url: string; phone: string; fullName: string; again: boolean };
type Answer = { team: Team; link?: Omit<SentLink, 'again'>; fieldErrors?: Record<string, string> };

const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Harare' });
const first = (name: string) => name.split(' ')[0];
const nice = (phone: string) => (phone.startsWith('+263') && phone.length === 13 ? `0${phone.slice(4, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}` : phone);

export function YourTeam() {
  const { user } = useAuth();
  const toast = useToast();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<SentLink | null>(null);
  const [adding, setAdding] = useState(false);
  const [leaving, setLeaving] = useState<Person | null>(null);
  const owner = user?.role === 'OWNER';

  const load = useCallback(async () => {
    const r = await send<Team>('/api/business/team');
    if (r.ok) { setTeam(r.data); setError(''); } else setError(r.data.error || 'Could not load your team. Try again.');
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch
    if (owner) load();
  }, [owner, load]);

  /** The errors of the form, or null when it is saved. */
  const act = async (body: Record<string, unknown>, done?: string): Promise<Record<string, string> | null> => {
    setBusy(true);
    const r = await send<Answer>('/api/business/team', 'POST', body);
    setBusy(false);
    if (!r.ok) {
      if (!r.data.fieldErrors) setError(r.data.error || 'Could not save. Try again.');
      return r.data.fieldErrors ?? {};
    }
    setError('');
    setTeam(r.data.team);
    // An older link on the screen may have just stopped working.
    setLink(r.data.link ? { ...r.data.link, again: body.action === 'new-link' } : null);
    if (done) toast.success(done);
    return null;
  };

  if (!user) return null;
  const here = team?.people.filter((p) => p.active) ?? [];
  const away = team?.people.filter((p) => !p.active) ?? [];
  const alone = team !== null && here.length === 1 && !team.invites.length;
  return (
    <div className="mx-auto max-w-md space-y-4 p-4 lg:p-6">
      <h1 className="text-xl font-bold text-slate-900 lg:text-2xl">Your team</h1>
      {!owner ? <p className="text-sm text-slate-600">Only the owner can see this.</p> : (
        <>
          <p className="text-sm text-slate-600">Everybody has their own sign-in, so you always see who did what. Do not share your password.</p>
          <LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>
          {!team && (error ? <button type="button" className="btn btn-secondary min-h-12" onClick={load}>Try again</button> : <p role="status" className="text-sm text-slate-600">Loading…</p>)}
          {link && <LinkCard key={link.url} link={link} onClose={() => setLink(null)} />}
          {team && (adding
            ? <AddPerson busy={busy} onCancel={() => setAdding(false)} onAdd={async (d) => { const e = await act({ action: 'invite', ...d }); if (!e) setAdding(false); return e; }} />
            : !link && <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => setAdding(true)} data-testid="team-add">Add a person</button>)}
          {alone && !adding && !link && <p className="text-sm text-slate-600">Nobody else helps in your shop yet.</p>}
          {team && team.invites.filter((i) => i.userId === null).map((i) => (
            <Waiting key={i.id} invite={i} busy={busy}
              onAgain={() => act({ action: 'invite', fullName: i.fullName, phone: i.phone, role: i.role })}
              onBack={() => act({ action: 'withdraw', inviteId: i.id }, 'The link does not work any more')} />
          ))}
          {here.map((p) => (
            <PersonCard key={p.id} person={p} busy={busy} sent={team?.invites.find((i) => i.userId === p.id && !i.expired) ?? null}
              onRole={(role) => act({ action: 'role', userId: p.id, role }, 'Saved')}
              onLink={(phone) => act({ action: 'new-link', userId: p.id, ...(phone ? { phone } : {}) })}
              onRemove={() => setLeaving(p)} />
          ))}
          {away.length > 0 && (
            <section aria-label="Not in your team now" className="flex flex-col gap-1">
              <h2 className="m-0 text-base font-semibold text-slate-900">Not in your team now</h2>
              <p className="m-0 text-sm text-slate-600">They cannot sign in. What they wrote down stays in your records.</p>
              {away.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 border-b border-slate-200 py-2" data-testid={`team-away-${p.username}`}>
                  <span className="min-w-0 break-words text-slate-800">{p.fullName}</span>
                  <button type="button" className="link-btn min-h-11 shrink-0" disabled={busy} onClick={() => act({ action: 'let-back', userId: p.id }, `${first(p.fullName)} can sign in again`)}>Let back in<span className="sr-only">: {p.fullName}</span></button>
                </div>
              ))}
            </section>
          )}
          <ConfirmDialog open={leaving !== null} title={`Remove ${leaving?.fullName ?? ''}?`} message={`${first(leaving?.fullName ?? '')} is signed out on every phone at once and cannot sign in again. Sales and products they added stay. You can let them back in later.`} confirmText="Remove" variant="danger"
            onCancel={() => setLeaving(null)} onConfirm={() => { const p = leaving!; setLeaving(null); act({ action: 'remove', userId: p.id }, `${first(p.fullName)} is out`); }} />
        </>
      )}
    </div>
  );
}

function LinkCard({ link, onClose }: { link: SentLink; onClose: () => void }) {
  const brand = useBrand();
  const title = useRef<HTMLHeadingElement>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); title.current?.scrollIntoView({ block: 'center' }); }, []);
  const text = link.again
    ? `Hello ${first(link.fullName)}. Open this link to choose a new password for ${brand.name}. It is only for you, works once, and ends in 3 days: ${link.url}`
    : `Hello ${first(link.fullName)}. ${brand.name} invites you to help in the shop. Open this link and choose a password. It is only for you, works once, and ends in 3 days: ${link.url}`;
  return (
    <section className="card flex flex-col gap-3 border-brand-olive-200" data-testid="team-link">
      <h2 ref={title} tabIndex={-1} className="m-0 text-base font-semibold text-slate-900 outline-none">Now send {first(link.fullName)} the link</h2>
      <p className="m-0 text-sm text-slate-700">Send it to {nice(link.phone)} only. It works once, for 3 days, and you see it only now.</p>
      <a href={`https://wa.me/${link.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer" className="btn btn-primary min-h-12 w-full" data-testid="team-send">Send on WhatsApp<span className="sr-only"> (opens in a new tab)</span></a>
      <button type="button" className="btn btn-secondary min-h-12 w-full" onClick={async () => { try { await navigator.clipboard.writeText(link.url); setCopied(true); } catch { setCopied(false); } }}>Copy the link</button>
      <LiveMessage tone="done" className="text-sm text-slate-700">{copied === true ? 'Copied.' : ''}</LiveMessage>
      {copied === false && <p className="m-0 select-all break-all rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{link.url}</p>}
      <button type="button" className="link-btn min-h-11" onClick={onClose} data-testid="team-link-done">I have sent it</button>
    </section>
  );
}

function RoleChoice({ name, value, onChange, error }: { name: string; value: string; onChange: (r: TeamRole) => void; error?: string }) {
  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0" aria-describedby={`${name}-error`}>
      <legend className="mb-1.5 text-sm font-medium text-slate-700">What may they do?</legend>
      {TEAM_ROLES.map((t, i) => (
        <label key={t.role} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${value === t.role ? 'border-brand-olive bg-brand-olive-50' : 'border-slate-200'}`}>
          <input id={i === 0 ? name : undefined} type="radio" name={name} className="mt-0.5 h-5 w-5 shrink-0" checked={value === t.role} onChange={() => onChange(t.role)} data-testid={`${name}-${t.role}`} />
          <span><span className="block font-medium text-slate-900">{t.name}</span><span className="block text-sm text-slate-600">{t.can}</span></span>
        </label>
      ))}
      <div id={`${name}-error`}><LiveMessage tone="error" className="text-sm text-rose-700">{error}</LiveMessage></div>
    </fieldset>
  );
}

function AddPerson({ busy, onAdd, onCancel }: { busy: boolean; onAdd: (d: { fullName: string; phone: string; role: string }) => Promise<Record<string, string> | null>; onCancel: () => void }) {
  const [form, setForm] = useState({ fullName: '', phone: '', role: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (key: keyof typeof form, value: string) => { setForm((f) => ({ ...f, [key]: value })); setErrors((e) => ({ ...e, [key]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = (await onAdd(form)) ?? {};
    setErrors(found);
    const wrong = (['fullName', 'phone', 'role'] as const).find((k) => found[k]);
    if (wrong) document.getElementById({ fullName: 'team-name', phone: 'team-phone', role: 'team-role' }[wrong])?.focus();
  };
  return (
    <form onSubmit={save} noValidate className="card flex flex-col gap-4" aria-label="Add a person">
      <Field id="team-name" label="Their name" error={errors.fullName}><input id="team-name" aria-labelledby="team-name-label" className="input min-h-12" value={form.fullName} maxLength={80} autoComplete="off" autoFocus aria-invalid={!!errors.fullName} onChange={(e) => set('fullName', e.target.value)} /></Field>
      <Field id="team-phone" label="Their WhatsApp number" hint="Only somebody who knows this number can use the link" error={errors.phone}><input id="team-phone" aria-labelledby="team-phone-label" className="input min-h-12" type="tel" inputMode="tel" autoComplete="off" placeholder="077 123 4567" value={form.phone} aria-invalid={!!errors.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
      <RoleChoice name="team-role" value={form.role} onChange={(r) => set('role', r)} error={errors.role} />
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button type="submit" className="btn btn-primary min-h-12" disabled={busy} data-testid="team-invite">{busy ? 'One moment…' : 'Make the link'}</button>
        <button type="button" className="btn btn-secondary min-h-12" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Waiting({ invite: i, busy, onAgain, onBack }: { invite: OpenInvite; busy: boolean; onAgain: () => void; onBack: () => void }) {
  return (
    <section className="card flex flex-col items-start gap-2" aria-label={i.fullName} data-testid={`team-waiting-${i.id}`}>
      <h2 className="m-0 break-words text-base font-semibold text-slate-900">{i.fullName}</h2>
      <span className={`badge ${i.expired ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-900'}`}>{i.expired ? 'The link ended' : 'Has not started yet'}</span>
      <p className="m-0 text-sm text-slate-700">{roleName(i.role)} · {nice(i.phone)}{i.expired ? '' : `. The link ends on ${day.format(new Date(i.expiresAt))}.`}</p>
      <div className="flex flex-wrap gap-x-5">
        <button type="button" className="link-btn min-h-11" disabled={busy} onClick={onAgain}>Make a new link<span className="sr-only"> for {i.fullName}</span></button>
        <button type="button" className="link-btn min-h-11" disabled={busy} onClick={onBack}>{i.expired ? 'Take off the list' : 'Take the link back'}<span className="sr-only">: {i.fullName}</span></button>
      </div>
    </section>
  );
}

function PersonCard({ person: p, sent, busy, onRole, onLink, onRemove }: { person: Person; sent: OpenInvite | null; busy: boolean; onRole: (role: string) => Promise<unknown>; onLink: (phone?: string) => Promise<Record<string, string> | null>; onRemove: () => void }) {
  const [open, setOpen] = useState<'role' | 'link' | null>(null);
  const [role, setRole] = useState(p.role);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const owner = p.role === 'OWNER';
  const makeLink = async () => {
    const found = await onLink(p.phone ? undefined : phone);
    if (found) setError(found.phone ?? ''); else setOpen(null);
  };
  return (
    <section className="card flex flex-col items-start gap-2" aria-label={p.fullName} data-testid={`team-${p.username}`}>
      <h2 className="m-0 break-words text-base font-semibold text-slate-900">{p.fullName}{p.you && <span className="font-normal text-slate-500"> (you)</span>}</h2>
      <span className="badge badge-neutral" data-testid="team-role-name">{roleName(p.role)}</span>
      <p className="m-0 break-all text-sm text-slate-700">Signs in as {p.username}{p.phone ? ` · ${nice(p.phone)}` : ''}{p.secondStep ? ` · with a code from ${p.you ? 'your' : 'their'} phone` : ''}</p>
      {sent && <p className="m-0 text-sm text-slate-700">A link for a new password ends on {day.format(new Date(sent.expiresAt))}. Until it is used, the old password still works.</p>}
      {!owner && open === null && (
        <div className="flex flex-wrap gap-x-5">
          <button type="button" className="link-btn min-h-11" onClick={() => { setRole(p.role); setOpen('role'); }} data-testid={`team-change-${p.username}`}>Change what they may do<span className="sr-only">: {p.fullName}</span></button>
          <button type="button" className="link-btn min-h-11" onClick={() => { setError(''); setOpen('link'); }}>{p.secondStep ? 'Forgot password or lost phone' : 'Forgot password'}<span className="sr-only">: {p.fullName}</span></button>
          <button type="button" className="link-btn min-h-11 text-rose-700" disabled={busy} onClick={onRemove} data-testid={`team-remove-${p.username}`}>Remove<span className="sr-only"> {p.fullName}</span></button>
        </div>
      )}
      {open === 'role' && (
        <div className="flex w-full flex-col gap-3">
          <RoleChoice name={`role-${p.id}`} value={role} onChange={setRole} />
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" className="btn btn-primary min-h-12" disabled={busy || role === p.role} onClick={async () => { await onRole(role); setOpen(null); }} data-testid="team-role-save">Save</button>
            <button type="button" className="btn btn-secondary min-h-12" onClick={() => setOpen(null)}>Cancel</button>
          </div>
        </div>
      )}
      {open === 'link' && (
        <div className="flex w-full flex-col gap-3">
          <p className="m-0 text-sm text-slate-700">Make a link where {first(p.fullName)} chooses a new password. {p.phone ? `Send it to ${nice(p.phone)}.` : ''}</p>
          {!p.phone && <Field id={`team-phone-${p.id}`} label="Their WhatsApp number" error={error}><input id={`team-phone-${p.id}`} aria-labelledby={`team-phone-${p.id}-label`} className="input min-h-12" type="tel" inputMode="tel" placeholder="077 123 4567" value={phone} aria-invalid={!!error} onChange={(e) => { setPhone(e.target.value); setError(''); }} /></Field>}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" className="btn btn-primary min-h-12" disabled={busy} onClick={makeLink}>Make the link</button>
            <button type="button" className="btn btn-secondary min-h-12" onClick={() => setOpen(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
