'use client';

// Multi-store: the Stores screen, for the people who run VYRA (User.platformAdmin). Make a store (it starts as a
// draft, seen only by its people), put it live on the main VYRA page, pause it, and choose who works in it.
// API: /api/stores (src/app/api/stores). See docs/stores.md.
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { STOREFRONT_PREFIX } from '@/lib/host-routing';
import { SITE_ROUTES, sitePath, storeBase } from '@/lib/storefront/paths';

type Member = { userId: number; username: string; fullName: string; active: boolean; role: 'OWNER' | 'STAFF' };
type Store = { key: string; name: string; status: 'DRAFT' | 'LIVE' | 'PAUSED'; members: Member[] };
type Person = { id: number; username: string; fullName: string };

const STATUS_WORDS: Record<Store['status'], string> = {
  DRAFT: 'Not live yet: only its people can see it',
  LIVE: 'Live: on its own site and the main VYRA page',
  PAUSED: 'Paused: hidden from everyone',
};

/** "Grace & Co." -> "grace-co" (the server checks it again). */
function suggestKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

export default function StoresPage() {
  const { user, loading } = useAuth();
  const [stores, setStores] = useState<Store[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([send('/api/stores', 'GET'), send('/api/stores/people', 'GET')]);
      setStores(s.stores);
      setPeople(p.people);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the stores');
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set after the fetch resolves
    if (user?.platformAdmin) load();
  }, [user?.platformAdmin, load]);

  if (loading) return null;
  if (!user?.platformAdmin) {
    return (
      <div className="p-4 lg:p-6 max-w-2xl mx-auto">
        <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Stores</h1>
        <p className="mt-2 text-slate-600">Only the people who run VYRA can manage stores.</p>
      </div>
    );
  }

  const done = async (text: string) => {
    setMessage(text);
    setError('');
    await load();
  };
  const fail = (e: unknown) => {
    setMessage('');
    setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
  };

  return (
    <div className="p-4 lg:p-6 space-y-5 max-w-3xl mx-auto">
      <div>
        <h1 className="text-xl lg:text-2xl font-bold text-slate-900">Stores</h1>
        <p className="mt-1 text-sm text-slate-600">
          Each store has its own products, sales, cash, website and marketing, at its own address. Live stores also show on
          the main VYRA page.
        </p>
      </div>

      <div aria-live="polite">
        {message ? <p className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800" data-testid="stores-message">{message}</p> : null}
        {error ? <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="stores-error">{error}</p> : null}
      </div>

      <NewStoreForm people={people} onDone={done} onFail={fail} />

      {stores === null ? (
        <p className="text-sm text-slate-500">Loading the stores…</p>
      ) : (
        <ul className="space-y-4" data-testid="stores-list">
          {stores.map((s) => (
            <StoreCard key={s.key} store={s} people={people} onDone={done} onFail={fail} />
          ))}
        </ul>
      )}
    </div>
  );
}

function NewStoreForm({ people, onDone, onFail }: { people: Person[]; onDone: (m: string) => Promise<void>; onFail: (e: unknown) => void }) {
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [owner, setOwner] = useState('');
  const [saving, setSaving] = useState(false);
  const address = keyTouched ? key : suggestKey(name);

  return (
    <form
      className="card space-y-3"
      data-testid="new-store-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
          await send('/api/stores', 'POST', { name, key: address, ownerUserId: Number(owner) });
          setName('');
          setKey('');
          setKeyTouched(false);
          setOwner('');
          await onDone(`${name} is made. It is not live yet: check its website, then put it live.`);
        } catch (err) {
          onFail(err);
        } finally {
          setSaving(false);
        }
      }}
    >
      <h2 className="font-semibold text-slate-900">New store</h2>
      <div>
        <label htmlFor="store-name" className="label">Store name</label>
        <input id="store-name" className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} />
      </div>
      <div>
        <label htmlFor="store-key" className="label">Address</label>
        <div className="flex items-center gap-1">
          <span className="text-sm text-slate-500" aria-hidden="true">vyra.co.zw/</span>
          <input
            id="store-key"
            className="input"
            value={address}
            onChange={(e) => {
              setKeyTouched(true);
              setKey(e.target.value.toLowerCase());
            }}
            required
            maxLength={40}
            pattern="[a-z0-9][a-z0-9-]{1,39}"
            aria-describedby="store-key-help"
          />
        </div>
        <p id="store-key-help" className="mt-1 text-xs text-slate-500">
          Lowercase letters, numbers and dashes. It can&apos;t be changed later, because links to the store use it.
        </p>
      </div>
      <div>
        <label htmlFor="store-owner" className="label">Owner</label>
        <select id="store-owner" className="input" value={owner} onChange={(e) => setOwner(e.target.value)} required>
          <option value="">Choose a person</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.fullName} ({p.username})
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">To add someone new, make the store with yourself as owner, then add them below.</p>
      </div>
      <button type="submit" className="btn-primary min-h-11" disabled={saving}>
        {saving ? 'Making the store…' : 'Make the store'}
      </button>
    </form>
  );
}

function StoreCard({ store, people, onDone, onFail }: { store: Store; people: Person[]; onDone: (m: string) => Promise<void>; onFail: (e: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, text: string) => {
    setBusy(true);
    try {
      await fn();
      await onDone(text);
    } catch (err) {
      onFail(err);
    } finally {
      setBusy(false);
    }
  };
  const siteHref = sitePath(storeBase(STOREFRONT_PREFIX, store.key), SITE_ROUTES.home);

  return (
    <li className="card space-y-3" data-testid={`store-${store.key}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">{store.name}</h2>
          <p className="text-sm text-slate-500">vyra.co.zw/{store.key}</p>
        </div>
        <a href={siteHref} target="_blank" rel="noopener" className="text-sm font-medium text-brand-olive-700 underline min-h-11 inline-flex items-center">
          Open its website<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>

      <div>
        <label htmlFor={`status-${store.key}`} className="label">Status</label>
        <select
          id={`status-${store.key}`}
          className="input"
          value={store.status}
          disabled={busy}
          onChange={(e) =>
            run(() => send(`/api/stores/${store.key}`, 'PATCH', { status: e.target.value }), `${store.name}: ${STATUS_WORDS[e.target.value as Store['status']]}.`)
          }
        >
          {(['DRAFT', 'LIVE', 'PAUSED'] as const).map((s) => (
            <option key={s} value={s}>
              {STATUS_WORDS[s]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <h3 className="text-sm font-medium text-slate-700">People</h3>
        <ul className="mt-1 divide-y divide-slate-100">
          {store.members.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {m.fullName} <span className="text-slate-500">({m.username})</span>
              </span>
              <label className="sr-only" htmlFor={`role-${store.key}-${m.userId}`}>Role of {m.fullName}</label>
              <select
                id={`role-${store.key}-${m.userId}`}
                className="input w-auto"
                value={m.role}
                disabled={busy}
                onChange={(e) => run(() => send(`/api/stores/${store.key}/members`, 'PUT', { userId: m.userId, role: e.target.value }), `${m.fullName} is now ${e.target.value === 'OWNER' ? 'an owner' : 'staff'} in ${store.name}.`)}
              >
                <option value="OWNER">Owner</option>
                <option value="STAFF">Staff</option>
              </select>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-slate-200 px-3 text-slate-600 hover:border-rose-200 hover:text-rose-700"
                disabled={busy}
                onClick={() => run(() => send(`/api/stores/${store.key}/members`, 'DELETE', { userId: m.userId }), `${m.fullName} no longer works in ${store.name}.`)}
              >
                Remove<span className="sr-only"> {m.fullName}</span>
              </button>
            </li>
          ))}
        </ul>
        <AddPerson store={store} people={people} busy={busy} run={run} />
      </div>
    </li>
  );
}

function AddPerson({ store, people, busy, run }: { store: Store; people: Person[]; busy: boolean; run: (fn: () => Promise<unknown>, text: string) => Promise<void> }) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<'OWNER' | 'STAFF'>('STAFF');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const id = (x: string) => `${x}-${store.key}`;
  const inStore = new Set(store.members.map((m) => m.userId));

  return (
    <form
      className="mt-2 space-y-2 rounded-lg bg-slate-50 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const body = mode === 'existing' ? { userId: Number(userId), role } : { newPerson: { username, fullName, password }, role };
        const who = mode === 'existing' ? people.find((p) => p.id === Number(userId))?.fullName ?? 'They' : fullName;
        run(() => send(`/api/stores/${store.key}/members`, 'PUT', body), `${who} now works in ${store.name}.`).then(() => {
          setUserId('');
          setUsername('');
          setFullName('');
          setPassword('');
        });
      }}
    >
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="sr-only">Add a person to {store.name}</legend>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="radio" name={id('mode')} checked={mode === 'existing'} onChange={() => setMode('existing')} /> Someone who can already sign in
        </label>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input type="radio" name={id('mode')} checked={mode === 'new'} onChange={() => setMode('new')} /> A new person
        </label>
      </fieldset>
      {mode === 'existing' ? (
        <div>
          <label htmlFor={id('person')} className="label">Person</label>
          <select id={id('person')} className="input" value={userId} onChange={(e) => setUserId(e.target.value)} required>
            <option value="">Choose a person</option>
            {people.filter((p) => !inStore.has(p.id)).map((p) => (
              <option key={p.id} value={p.id}>
                {p.fullName} ({p.username})
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="grid gap-2 sm:grid-cols-3">
          <div>
            <label htmlFor={id('fullname')} className="label">Name</label>
            <input id={id('fullname')} className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} required maxLength={80} />
          </div>
          <div>
            <label htmlFor={id('username')} className="label">Username</label>
            <input id={id('username')} className="input" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="off" />
          </div>
          <div>
            <label htmlFor={id('password')} className="label">First password</label>
            <input id={id('password')} className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={12} autoComplete="new-password" />
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor={id('role')} className="label">Role</label>
          <select id={id('role')} className="input" value={role} onChange={(e) => setRole(e.target.value as 'OWNER' | 'STAFF')}>
            <option value="STAFF">Staff</option>
            <option value="OWNER">Owner</option>
          </select>
        </div>
        <button type="submit" className="btn-secondary min-h-11" disabled={busy}>
          Add to {store.name}
        </button>
      </div>
    </form>
  );
}
