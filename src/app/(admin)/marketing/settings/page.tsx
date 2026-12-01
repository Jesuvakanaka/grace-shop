'use client';
// ZP-1200: Marketing settings. The live switch, spend cap, weekly target, brand voice, pixel and feed (stored for later).
// ZP-1106: "Your business" (MM-01) at the top: the shop's confirmed facts and the catalogue's truth.
import React, { useEffect, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { BusinessTruth } from '@/components/marketing/BusinessTruth';
import { StopEverything } from '@/components/marketing/StopEverything';
import { useToast } from '@/components/Toast';
import { mk } from '@/components/marketing/api';
import { Card, ErrorNote, Loading, useHubStatus } from '@/components/marketing/parts';
import { SHOP_NAME, shopLine } from '@/lib/marketing/ai/shop';
import { centsToUsd, usdToCents } from '@/lib/marketing/ui';

interface Settings { liveEnabled: boolean; monthlySpendCapCents: number; metaPixelId: string | null; productFeedEnabled: boolean; weeklyPostTarget: number; brandVoice: string | null; shopDescription: string | null; policyDelivery: string | null; policyReturns: string | null; policyOrdering: string | null; retentionEnabled: boolean; enquiryRetentionMonths: number; sendErrorRetentionMonths: number; quickPostOnly: boolean; revision: number }

export default function SettingsPage() {
  const toast = useToast();
  const { reload } = useHubStatus();
  const [s, setS] = useState<Settings | null>(null);
  const [envOn, setEnvOn] = useState(false);
  // ZP-1120 (MM-15-AC2): whether this server is the live shop; on any other copy nothing reaches a real account.
  const [server, setServer] = useState<{ production: boolean; note: string | null } | null>(null);
  const [cap, setCap] = useState('');
  const [target, setTarget] = useState('7');
  const [voice, setVoice] = useState('');
  const [about, setAbout] = useState('');
  const [delivery, setDelivery] = useState('');
  const [returns, setReturns] = useState('');
  const [ordering, setOrdering] = useState('');
  const [pixel, setPixel] = useState('');
  const [feed, setFeed] = useState(false);
  // ZP-1120 (MM-15-AC5): how long personal details are kept. Off until the owner turns it on.
  const [keepOn, setKeepOn] = useState(false);
  const [enqMonths, setEnqMonths] = useState('24');
  const [errMonths, setErrMonths] = useState('12');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLive, setConfirmLive] = useState(false);
  // ZP-1106: bumped after each save so "Your business" shows the new confirmations.
  const [version, setVersion] = useState(0);

  const apply = (d: { settings: Settings; liveAllowedByEnv: boolean; server?: { production: boolean; note: string | null } }) => {
    setS(d.settings);
    setEnvOn(d.liveAllowedByEnv);
    if (d.server) setServer(d.server);
    setCap(centsToUsd(d.settings.monthlySpendCapCents));
    setTarget(String(d.settings.weeklyPostTarget));
    setVoice(d.settings.brandVoice ?? '');
    setAbout(d.settings.shopDescription ?? '');
    setDelivery(d.settings.policyDelivery ?? '');
    setReturns(d.settings.policyReturns ?? '');
    setOrdering(d.settings.policyOrdering ?? '');
    setPixel(d.settings.metaPixelId ?? '');
    setFeed(d.settings.productFeedEnabled);
    setKeepOn(d.settings.retentionEnabled);
    setEnqMonths(String(d.settings.enquiryRetentionMonths));
    setErrMonths(String(d.settings.sendErrorRetentionMonths));
  };
  useEffect(() => {
    mk<{ settings: Settings; liveAllowedByEnv: boolean }>('/api/marketing/settings').then(apply).catch((e) => setError(e.message));
  }, []);

  const put = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      apply(await mk('/api/marketing/settings', { method: 'PUT', body: { ...body, revision: s?.revision } }));
      reload();
      setVersion((v) => v + 1);
      toast.success(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const capCents = usdToCents(cap);
    if (capCents === undefined || capCents === null) return setError('The monthly spend cap must be an amount like 100 or 49.99 (use 0 for no spending).');
    const t = Number(target);
    if (!Number.isInteger(t) || t < 0 || t > 100) return setError('The weekly post target must be a whole number from 0 to 100.');
    void put({ monthlySpendCapCents: capCents, weeklyPostTarget: t, brandVoice: voice || null, shopDescription: about || null, policyDelivery: delivery || null, policyReturns: returns || null, policyOrdering: ordering || null, metaPixelId: pixel || null, productFeedEnabled: feed }, 'Settings saved.');
  };

  const saveRetention = (e: React.FormEvent) => {
    e.preventDefault();
    const a = Number(enqMonths);
    const b = Number(errMonths);
    if (![a, b].every((n) => Number.isInteger(n) && n >= 1 && n <= 120)) return setError('Each period must be a whole number of months from 1 to 120.');
    void put({ retentionEnabled: keepOn, enquiryRetentionMonths: a, sendErrorRetentionMonths: b }, keepOn ? 'Old personal details will be cleared each day.' : 'Old personal details are kept until you erase them.');
  };

  if (!s) return error ? <ErrorNote message={error} /> : <Loading />;

  return (
    <div className="space-y-6 max-w-2xl">
      <ErrorNote message={error} />
      <Card className="space-y-3" data-testid="quick-only-card">
        <h2 className="font-serif text-xl font-semibold">Show only Quick post</h2>
        <p className="text-sm text-slate-600">
          When this is on, Marketing shows only Quick post and the screens it uses: Approvals, Ads, Channels and these Settings. The other screens are hidden, not deleted, and come back as they were when you turn this off.
        </p>
        <label className="flex items-center gap-3 min-h-12">
          <input type="checkbox" className="h-6 w-6" checked={s.quickPostOnly} disabled={busy} onChange={() => void put({ quickPostOnly: !s.quickPostOnly }, s.quickPostOnly ? 'All Marketing screens are back.' : 'Marketing now shows only Quick post.')} data-testid="quick-only-toggle" />
          <span className="font-medium">Show only Quick post is {s.quickPostOnly ? 'ON' : 'OFF'}</span>
        </label>
      </Card>
      <BusinessTruth key={version} onSaved={(revision) => { reload(); setS((p) => (p ? { ...p, revision } : p)); }} />
      <Card className="space-y-3">
        <h2 className="font-serif text-xl font-semibold">Live posting</h2>
        <p className="text-sm text-slate-600" data-testid="live-explainer">When this is on, approved posts can go out through connected channels.{server && !server.production ? '' : ' It only works when the server switch is also on.'}</p>
        {server && !server.production ? (
          <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="server-environment">{server.note}</p>
        ) : (
          <p className="text-sm" data-testid="server-switch">Server switch: <strong>{envOn ? 'on' : 'off'}</strong>{envOn ? '' : ' (nothing can go live until it is turned on on the server)'}</p>
        )}
        <label className="flex items-center gap-3 min-h-12">
          <input type="checkbox" className="h-6 w-6" checked={s.liveEnabled} disabled={busy} onChange={() => (s.liveEnabled ? void put({ liveEnabled: false }, 'Live posting is off.') : setConfirmLive(true))} data-testid="live-toggle" />
          <span className="font-medium">Live posting is {s.liveEnabled ? 'ON' : 'OFF'}</span>
        </label>
      </Card>

      <StopEverything onStopped={() => { reload(); mk<{ settings: Settings; liveAllowedByEnv: boolean }>('/api/marketing/settings').then(apply).catch(() => undefined); }} />

      <form onSubmit={save} className="space-y-6">
        <Card className="space-y-4">
          <div>
            <label className="label" htmlFor="s-cap">Monthly spend cap for ads (USD)</label>
            <input id="s-cap" className="input" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} data-testid="spend-cap" />
            <p className="text-xs text-slate-500 mt-1">Ads can never push the month above this. 0 means no ad can be created.</p>
          </div>
          <div>
            <label className="label" htmlFor="s-target">Posts you aim to share each week</label>
            <input id="s-target" className="input" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value)} data-testid="weekly-target" />
          </div>
          <div>
            <label className="label" htmlFor="s-voice">Brand voice notes</label>
            <textarea id="s-voice" className="input min-h-28" value={voice} onChange={(e) => setVoice(e.target.value)} maxLength={1000} placeholder="For example: warm, plain words, never pushy." data-testid="brand-voice" />
            <p className="text-xs text-slate-500 mt-1">Guidance for the AI writer on how the shop sounds.</p>
          </div>
        </Card>
        <Card className="space-y-4">
          <h2 className="font-serif text-xl font-semibold">What the AI knows about the shop</h2>
          <p className="text-sm text-slate-600">The AI only says what it is told here and on each product. Anything you leave empty it will not mention, and it will ask you instead of guessing.</p>
          <div>
            <label className="label" htmlFor="s-about">The shop in one line</label>
            <input id="s-about" className="input" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={200} placeholder="For example: a family clothing shop" data-testid="shop-description" />
            <p className="text-xs text-slate-500 mt-1">Every AI request opens with &quot;{shopLine({ name: SHOP_NAME, description: about.trim().replace(/\.+$/, '') })}&quot;.{about.trim() ? '' : ' Until you write a line, the AI is told only the name, so it never guesses what kind of shop this is.'}</p>
          </div>
          <div>
            <label className="label" htmlFor="s-delivery">Delivery</label>
            <textarea id="s-delivery" className="input min-h-20" value={delivery} onChange={(e) => setDelivery(e.target.value)} maxLength={500} placeholder="For example: where you deliver and how long it takes." data-testid="policy-delivery" />
          </div>
          <div>
            <label className="label" htmlFor="s-returns">Returns and exchanges</label>
            <textarea id="s-returns" className="input min-h-20" value={returns} onChange={(e) => setReturns(e.target.value)} maxLength={500} placeholder="For example: whether a size can be exchanged, and within how many days." data-testid="policy-returns" />
          </div>
          <div>
            <label className="label" htmlFor="s-ordering">How to order</label>
            <textarea id="s-ordering" className="input min-h-20" value={ordering} onChange={(e) => setOrdering(e.target.value)} maxLength={500} placeholder="For example: message us on WhatsApp, or order on the website." data-testid="policy-ordering" />
          </div>
          <p className="text-xs text-slate-500">Leave amounts of money out of these boxes: the shop adds prices itself, so the AI is not allowed to write them.</p>
        </Card>
        <Card className="space-y-4">
          <h2 className="font-serif text-xl font-semibold">For later</h2>
          <p className="text-sm text-slate-600">These are saved now and used when the matching feature arrives. They change nothing yet.</p>
          <div>
            <label className="label" htmlFor="s-pixel">Meta Pixel ID</label>
            <input id="s-pixel" className="input" inputMode="numeric" value={pixel} onChange={(e) => setPixel(e.target.value)} maxLength={32} data-testid="pixel-id" />
          </div>
          <label className="flex items-center gap-3 min-h-12"><input type="checkbox" className="h-6 w-6" checked={feed} onChange={(e) => setFeed(e.target.checked)} /><span>Product feed for shopping channels</span></label>
        </Card>
        <button type="submit" className="btn btn-primary" disabled={busy} data-testid="settings-save">Save settings</button>
      </form>

      <form onSubmit={saveRetention} data-testid="retention-form">
        <Card className="space-y-4">
          <h2 className="font-serif text-xl font-semibold">How long to keep personal details</h2>
          <p className="text-sm text-slate-600">When this is on, the daily job clears names, phone numbers and messages from finished enquiries, and old delivery error notes, after the periods below. Nothing is deleted: your sales, the record of who agreed or asked to stop, and the activity log stay. Check these periods suit the law where you trade.</p>
          <label className="flex items-center gap-3 min-h-12">
            <input type="checkbox" className="h-6 w-6" checked={keepOn} disabled={busy} onChange={(e) => setKeepOn(e.target.checked)} data-testid="retention-toggle" />
            <span className="font-medium">Clear old personal details automatically</span>
          </label>
          <div>
            <label className="label" htmlFor="s-enq-months">Finished enquiries: clear after this many months (suggested 24)</label>
            <input id="s-enq-months" className="input" inputMode="numeric" value={enqMonths} onChange={(e) => setEnqMonths(e.target.value)} data-testid="retention-enquiry-months" />
            <p className="text-xs text-slate-500 mt-1">An enquiry counts as finished once it is marked Won or Lost, and the period counts from its last change.</p>
          </div>
          <div>
            <label className="label" htmlFor="s-err-months">Message delivery errors: clear after this many months (suggested 12)</label>
            <input id="s-err-months" className="input" inputMode="numeric" value={errMonths} onChange={(e) => setErrMonths(e.target.value)} data-testid="retention-error-months" />
          </div>
          <button type="submit" className="btn btn-primary min-h-[44px]" disabled={busy} data-testid="retention-save">Save</button>
        </Card>
      </form>

      <ConfirmDialog
        open={confirmLive}
        title="Turn live posting on?"
        message="Approved posts on connected channels will be able to go out for real. This only works while the server switch is on too, and every post still needs your approval first."
        confirmText="Turn on"
        onCancel={() => setConfirmLive(false)}
        onConfirm={() => { setConfirmLive(false); void put({ liveEnabled: true }, 'Live posting is on.'); }}
      />
    </div>
  );
}
