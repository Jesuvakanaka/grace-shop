'use client';

// ZP-1672: a website's own address, hours, story and so on, or the shop's. Made for a phone first.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/AuthProvider';
import { HoursFields, weekForm, weekHours, type WeekForm } from '@/components/HoursFields';
import { useToast } from '@/components/Toast';
import { Field, OwnersOnly, Picture, send, UploadButton } from '@/components/websites-ui';
import type { Website } from '@/lib/business-context';
import { MAX_LENGTH, type SiteSettingsData } from '@/lib/site-settings/schema';
import { checkOwnDetails, OWN_GROUPS, OWN_GROUP_IDS, type OwnDetailsPatch, type OwnGroup } from '@/lib/websites/own-details';
import { GROUP_WORDS } from './groups';

type Data = { site: Website; shop: SiteSettingsData };
type Errors = Record<string, string>;
/** Every field of the groups as typed. An empty text means "nothing". */
type Form = { texts: Record<string, string>; hoursShown: boolean; week: WeekForm; aboutImageKey: string | null; own: Record<OwnGroup, boolean> };

const TEXTS = [...OWN_GROUPS.contact, 'address', 'holidayNote', 'mapUrl', 'paymentMethods', 'aboutHeadline', 'aboutStory', ...OWN_GROUPS.social, ...OWN_GROUPS.words] as const;
type TextField = (typeof TEXTS)[number];

function formOf({ site, shop }: Data): Form {
  // A group that is the shop's starts with the shop's words, so there is less to type.
  const now: SiteSettingsData = Object.assign({}, shop, ...Object.values(site.own));
  return {
    texts: Object.fromEntries(TEXTS.map((f) => [f, now[f] ?? ''])),
    hoursShown: now.openingHours !== null, week: weekForm(now.openingHours), aboutImageKey: now.aboutImageKey,
    own: Object.fromEntries(OWN_GROUP_IDS.map((g) => [g, !!site.own[g]])) as Form['own'],
  };
}

/** The groups that differ from what is saved. */
function changesOf(form: Form, { site, shop }: Data): Record<string, unknown> {
  const saved = site.own.visit ?? shop;
  // The exact point on the map belongs to one address and one map link.
  const samePlace = form.texts.address.trim() === (saved.address ?? '') && form.texts.mapUrl.trim() === (saved.mapUrl ?? '');
  const value = (f: string): unknown =>
    f === 'openingHours' ? (form.hoursShown ? weekHours(form.week) : null)
      : f === 'aboutImageKey' ? form.aboutImageKey
        : f === 'latitude' || f === 'longitude' ? (samePlace ? saved[f] : null)
          : form.texts[f];
  const out: Record<string, unknown> = {};
  for (const g of OWN_GROUP_IDS) {
    const before = site.own[g] as Record<string, unknown> | undefined;
    if (!form.own[g]) { if (before) out[g] = null; continue; }
    const next = Object.fromEntries(OWN_GROUPS[g].map((f) => [f, value(f)]));
    if (!before || Object.entries(next).some(([f, v]) => JSON.stringify(v === '' ? null : v) !== JSON.stringify(before[f] ?? null))) out[g] = next;
  }
  return out;
}

const days = (n: number) => (n === 7 ? 'every day' : `${n} day${n === 1 ? '' : 's'} a week`);
/** What the shop's own details are now, in a few words. */
function shopWords(g: OwnGroup, s: SiteSettingsData): string {
  const open = s.openingHours ? Object.values(s.openingHours).filter((d) => !d.closed).length : 0;
  const parts = {
    contact: [s.phone, s.email],
    visit: [s.address, open ? `open ${days(open)}` : null],
    story: [s.aboutHeadline ?? s.aboutStory],
    social: [s.instagramUrl && 'Instagram', s.facebookUrl && 'Facebook', s.tiktokUrl && 'TikTok', s.googleReviewUrl && 'Google reviews'],
    words: [s.generalEnquiryMessage],
  }[g].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing is filled in there yet, so this website does not show it.';
}

export function OwnDetailsEditor({ siteId }: { siteId: string }) {
  const { isOwner, loading: authLoading } = useAuth();
  const toast = useToast();
  const url = `/api/website/sites/${encodeURIComponent(siteId)}/own`;
  const [data, setData] = useState<Data | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const show = (d: Data) => { setData(d); setForm(formOf(d)); };
  const load = useCallback(async () => {
    const r = await send<Data>(url);
    if (r.ok) show(r.data);
    else setProblem(r.data.error || 'Could not load these details.');
  }, [url]);
  useEffect(() => {
    window.scrollTo(0, 0); // the page before this one may have been far down
    if (!isOwner) return;
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [isOwner, load]);

  if (!authLoading && !isOwner) return <OwnersOnly />;
  const back = <Link href={`/website/sites/${encodeURIComponent(siteId)}`} className="mb-2 inline-flex min-h-11 items-center text-sm text-slate-600 hover:text-slate-900">‹ {data?.site.name ?? 'Back'}</Link>;
  if (!data || !form) {
    return (
      <div className="max-w-4xl p-4 md:p-6">
        {back}
        {problem ? <div className="card text-rose-700" role="alert">{problem} <button type="button" className="link-btn" onClick={load}>Try again</button></div> : <p className="text-slate-500">Loading…</p>}
      </div>
    );
  }
  if (data.site.wholeCatalogue) {
    return <div className="max-w-4xl p-4 md:p-6">{back}<div className="card">This is your only website, so these details are in <Link href="/website/settings" className="link-btn">Site settings</Link>.</div></div>;
  }

  const change = (patch: Partial<Form>, ...fields: string[]) => {
    setForm((f) => f && { ...f, ...patch });
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !fields.some((f) => k === f || k.startsWith(`${f}.`)))));
  };
  const setText = (f: TextField, v: string) => change({ texts: { ...form.texts, [f]: v } }, f);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const changes = changesOf(form, data);
    if (!Object.keys(changes).length) return toast.info('No changes to save');
    const failed = (found: Errors) => {
      setErrors(found);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-own] .input-error')?.focus());
    };
    const check = checkOwnDetails(changes);
    if (!check.ok) { toast.error('Please fix the highlighted fields'); return failed(check.errors); }
    setBusy(true);
    const r = await send<Data>(url, 'PATCH', check.value satisfies OwnDetailsPatch);
    setBusy(false);
    if (!r.ok) { toast.error(r.data.error || 'Could not save. Try again.'); return failed(r.data.fieldErrors ?? {}); }
    setErrors({});
    show(r.data);
    toast.success('Saved');
  };

  const text = (f: TextField, label: string, o: { hint?: string; rows?: number; max?: number; type?: string; placeholder?: string } = {}) => {
    const id = `own-${f}`;
    const { rows, max, type = 'text', placeholder, hint } = o;
    const shared = { id, 'aria-labelledby': `${id}-label`, className: errors[f] ? 'input-error' : 'input', maxLength: max, placeholder, value: form.texts[f], 'aria-invalid': !!errors[f] };
    return (
      <Field id={id} label={label} hint={hint} error={errors[f]}>
        {rows
          ? <textarea {...shared} id={`own-${f}`} aria-labelledby={`own-${f}-label`} rows={rows} onChange={(e) => setText(f, e.target.value)} />
          : <input {...shared} id={`own-${f}`} aria-labelledby={`own-${f}-label`} type={type} autoComplete="off" onChange={(e) => setText(f, e.target.value)} />}
      </Field>
    );
  };

  const fields: Record<OwnGroup, React.ReactNode> = {
    contact: <>
      {text('phone', 'Phone for calls', { type: 'tel', placeholder: '+263 77 123 4567', hint: 'Leave empty to show no Call button.' })}
      {text('email', 'Email', { type: 'email', placeholder: 'hello@example.com' })}
    </>,
    visit: <>
      {text('address', 'Address', { rows: 3, max: MAX_LENGTH.address })}
      <HoursFields shown={form.hoursShown} week={form.week} errors={errors} onDay={(d, p) => change({ hoursShown: true, week: { ...form.week, [d]: { ...form.week[d], ...p } } }, 'openingHours')} onHide={() => change({ hoursShown: false }, 'openingHours')} />
      {text('holidayNote', 'Holiday note', { max: MAX_LENGTH.holidayNote, placeholder: 'Closed on public holidays.' })}
      {text('mapUrl', 'Map link', { type: 'url', placeholder: 'https://maps.app.goo.gl/…', hint: 'In Google Maps, find your shop, tap Share and copy the link.' })}
      {text('paymentMethods', 'How customers can pay in the shop', { max: MAX_LENGTH.paymentMethods, placeholder: 'EcoCash · cash · card' })}
    </>,
    story: <>
      {text('aboutHeadline', 'Headline', { max: MAX_LENGTH.aboutHeadline })}
      {text('aboutStory', 'Story', { rows: 6, max: MAX_LENGTH.aboutStory })}
      <div>
        <span className="text-sm font-medium text-slate-700">Picture (optional)</span>
        <div className="mt-1.5 flex items-center gap-3">
          <Picture imageKey={form.aboutImageKey} size={64} alt="Story picture" />
          <UploadButton label={form.aboutImageKey ? 'Change picture' : 'Add picture'} testId="own-story-file" onDone={(aboutImageKey) => change({ aboutImageKey }, 'aboutImageKey')} onError={(m) => toast.error(m)} onBusy={setBusy} />
          {form.aboutImageKey && <button type="button" className="btn btn-ghost btn-sm" onClick={() => change({ aboutImageKey: null }, 'aboutImageKey')}>Remove</button>}
        </div>
        <p className="mt-1 text-xs text-rose-700" role="alert">{errors.aboutImageKey}</p>
      </div>
    </>,
    social: <>
      {text('instagramUrl', 'Instagram', { type: 'url', placeholder: 'https://instagram.com/…' })}
      {text('facebookUrl', 'Facebook', { type: 'url', placeholder: 'https://facebook.com/…' })}
      {text('tiktokUrl', 'TikTok', { type: 'url', placeholder: 'https://tiktok.com/@…' })}
      {text('googleReviewUrl', 'Google review link', { type: 'url', placeholder: 'https://g.page/r/…/review', hint: 'In your Google Business page, tap “Ask for reviews” and copy the link.' })}
    </>,
    words: <>
      {text('enquiryTemplate', 'Message about a product', { rows: 3, max: MAX_LENGTH.enquiryTemplate, hint: 'Keep {product} and {url}: the website puts the product’s name and link there.' })}
      {text('generalEnquiryMessage', 'Message about anything else', { rows: 2, max: MAX_LENGTH.generalEnquiryMessage })}
      {text('seoTitle', 'Name on Google', { max: MAX_LENGTH.seoTitle })}
      {text('seoDescription', 'Short description on Google', { rows: 2, max: MAX_LENGTH.seoDescription })}
    </>,
  };

  return (
    <form onSubmit={save} noValidate className="max-w-4xl space-y-5 p-4 pb-nav md:p-6" data-testid="own-form" data-own>
      <div>
        {back}
        <h1 className="break-words text-2xl font-bold">Address, hours and story</h1>
        <p className="m-0 mt-1 text-sm text-slate-600">
          {data.site.name} can show the same as your shop, which you write in <Link href="/website/settings" className="link-btn">Site settings</Link>, or its own.
        </p>
      </div>
      {OWN_GROUP_IDS.map((g) => (
        <section key={g} className="card flex flex-col gap-4" aria-labelledby={`own-${g}-title`} data-testid={`own-${g}`}>
          <h2 id={`own-${g}-title`} className="m-0 text-lg font-semibold text-slate-900">{GROUP_WORDS[g].title}</h2>
          <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label={`${GROUP_WORDS[g].title}: whose`}>
            {[false, true].map((own) => (
              <button key={String(own)} type="button" aria-pressed={form.own[g] === own} onClick={() => change({ own: { ...form.own, [g]: own } }, ...(own ? [] : OWN_GROUPS[g]))} className={`btn min-h-11 w-full ${form.own[g] === own ? 'btn-primary' : 'btn-secondary'}`}>
                {own ? 'Its own' : 'Same as my shop'}
              </button>
            ))}
          </div>
          {form.own[g] ? <><p className="m-0 text-sm text-slate-600">{GROUP_WORDS[g].hint}</p>{fields[g]}</> : (
            <p className="m-0 line-clamp-3 whitespace-pre-line break-words text-sm text-slate-600">
              {data.site.own[g] ? 'What this website has of its own is removed when you save.' : shopWords(g, data.shop)}
            </p>
          )}
        </section>
      ))}
      <button type="submit" className="btn btn-primary min-h-12 w-full sm:w-auto" disabled={busy} data-testid="own-save">{busy ? 'One moment…' : 'Save'}</button>
    </form>
  );
}
