'use client';
// ZP-1131 Quick post: the simple marketing tab. Choose the piece, say what we are saying (tag, price on or off),
// pick one of three AI lines or type your own, tick where it goes, send for approval. The caption under the line,
// the price and the tag ribbon all come from code and the product, never from the AI.
// Step 5 makes the tagged photo or a slideshow clip for TikTok and Reels from the piece's own photos, to download.
// "Advertise it" uses the same piece, tag, price and line to make an ordinary Meta ad draft (a goal, one of three
// audiences, a daily amount for a few days, a cap check) and sends it for approval: it is made paused, nothing is
// spent until the owner approves it and presses Start in the Ads tab.
// Screen rules (Michael, 28 Nov): clean, plain words, nothing only in a hover, 44px touch targets on phones.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/Toast';
import { mk, type ChannelItem } from '@/components/marketing/api';
import { Card, ErrorNote, Loading, useHubStatus } from '@/components/marketing/parts';
import { LINE_MAX, MAX_CLIP_PHOTOS, QUICK_CHANNELS, clipSeconds, TAG_DEFS, checkLine, composeCaption, money, photoMarks, priceOn, type QuickChannel, type QuickTag, type TagOption } from '@/lib/marketing/quick';
import { channelLabel } from '@/lib/marketing/ui';
import {
  ADVERT_DAYS, ADVERT_GOALS, ADVERT_PLACES, AUDIENCE_PRESETS, DAILY_USD, GOAL_DEFS, MAX_ADVERT_PHOTOS, PLACE_DEFS, PRESET_DEFS, advertTotalUsd,
  type AdvertGoal, type AdvertPlace, type AudiencePreset,
} from '@/lib/marketing/quick-advert';
import { readyCount } from '@/lib/marketing/quick-connections';
import { LiveMessage } from '@/components/LiveMessage';
import { ChosenMark } from '@/components/ui/ChosenMark';

/** What each channel takes (checked against each platform's posting rules, Nov 2026). */
const MEDIA_FORMATS: [string, string][] = [
  ['Facebook Page', 'photos, and vertical video as a Reel'],
  ['Instagram', 'photos in the feed, the clip as a Reel'],
  ['WhatsApp Status', 'a photo or the clip, shared from your phone'],
  ['TikTok', 'the clip (photo posts too, but video is what it shows most)'],
  ['YouTube Shorts', 'the clip (vertical video up to 3 minutes)'],
  ['Telegram, X, Threads', 'photos or video; Quick post sends the photo'],
  ['Pinterest', 'photos (video pins need an ads account)'],
];

interface Piece {
  id: number;
  name: string;
  slug: string | null;
  link: string | null;
  photos: { imageKey: string; url: string }[];
  tags: TagOption[];
  suggested: QuickTag;
  price: { usd: number | null; reason: string | null };
  quantity: number;
  preOrder: boolean;
}
interface AdvertCap { month: string; months: string[]; capCents: number; committedCents: number; remainingCents: number; wantedCents: number; ok: boolean; message: string | null }
interface AdvertOutcome { contentId: number; ad: { id: number; status: string }; submitted: boolean; problem: string | null; already: boolean }
/** '2026-11' → 'November'. */
const monthName = (m: string): string => { const d = new Date(`${m}-01T12:00:00Z`); return Number.isNaN(d.getTime()) ? m : d.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' }); };
/** Month labels such as '2026-12' written as month names, in any text. */
const monthWords = (t: string) => t.replace(/\b\d{4}-\d{2}\b/g, (m) => monthName(m));
const listWords = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const CTA_LABEL: Record<AdvertGoal, string> = { SEEN: 'Learn more', WEBSITE: 'Shop now', WHATSAPP: 'Send message' };
const pill = (on: boolean) => `${PILL} ${pillOn(on)}`;
interface SendOutcome { contentId: number; posts: { id: number; channelKind: string; status: string }[]; failed: { channel: string; reason: string }[]; already: boolean }

/**
 * How each channel frames the photo in the preview. Crops keep the top of the photo, so a head is never cut:
 * WhatsApp Status fills a tall screen, the Instagram feed is at most 4:5; the others show the whole photo.
 */
const PREVIEW_FRAME: Partial<Record<QuickChannel, string>> = {
  WHATSAPP_STATUS: 'aspect-[9/16] object-cover object-top',
  INSTAGRAM: 'aspect-[4/5] object-cover object-top',
};
const shortLink = (u: string | null) => (u ? u.replace(/^https?:\/\//, '') : 'your website link');
/** Tags that need product data the shop does not keep yet: hidden, not greyed, until that data exists. */
const NEEDS_DATA: QuickTag[] = ['SPECIAL', 'COMING_SOON'];
const PILL = 'min-h-11 rounded-full border px-4 text-sm disabled:opacity-40 disabled:cursor-not-allowed';
const pillOn = (on: boolean) => (on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-200');
const isReady = (st: string) => st === 'CONNECTED' || st === 'MANUAL';
const RIBBON_CLASS: Partial<Record<QuickTag, string>> = { SPECIAL: 'bg-rose-800', COMING_SOON: 'bg-teal-800', PRE_ORDER: 'bg-violet-800' };

export default function QuickPostPage() {
  const toast = useToast();
  const { status } = useHubStatus();
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [piece, setPiece] = useState<Piece | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [tag, setTag] = useState<QuickTag>('NONE');
  const [wantPrice, setWantPrice] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [line, setLine] = useState('');
  const [writing, setWriting] = useState(false);
  // Only ready channels start ticked; the rest can be ticked and wait in Approvals.
  const [picked, setPicked] = useState<QuickChannel[]>([]);
  const [preview, setPreview] = useState<QuickChannel>('FACEBOOK_PAGE');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<SendOutcome | null>(null);
  const [media, setMedia] = useState<'photo' | 'clip' | null>(null);
  const [clipPhotos, setClipPhotos] = useState<string[]>([]);
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const [clipName, setClipName] = useState('vyra-clip.mp4');
  const [mode, setMode] = useState<'post' | 'advert'>('post');
  const [goal, setGoal] = useState<AdvertGoal>('WEBSITE');
  const [place, setPlace] = useState<AdvertPlace>('BOTH');
  const [audience, setAudience] = useState<AudiencePreset>('WOMEN_HARARE');
  const [dailyUsd, setDailyUsd] = useState<number>(3);
  const [days, setDays] = useState<number>(7);
  const [cap, setCap] = useState<AdvertCap | null>(null);
  const [advert, setAdvert] = useState<AdvertOutcome | null>(null);
  const [adPhotos, setAdPhotos] = useState<string[]>([]);

  useEffect(() => {
    mk<{ pieces: Piece[] }>('/api/marketing/quick/pieces').then((d) => setPieces(d.pieces)).catch((e) => setError(e.message));
    mk<{ channels: ChannelItem[] }>('/api/marketing/channels').then((d) => {
      setChannels(d.channels);
      setPicked(QUICK_CHANNELS.filter((k) => isReady(d.channels.find((c) => c.kind === k)?.effectiveStatus ?? 'NOT_CONNECTED')));
    }).catch(() => {});
  }, []);

  const rule = TAG_DEFS[tag].price;
  const showPrice = priceOn(tag, wantPrice) && piece?.price.usd != null;
  const priceUsd = showPrice ? piece!.price.usd : null;
  const check = useMemo(() => checkLine(line, { tag, priceUsd, quantity: piece?.preOrder ? 0 : piece?.quantity ?? 0, allowed: piece ? piece.tags.map((t) => t.reason).join(' ') : '' }), [line, tag, priceUsd, piece]);
  const marks = photoMarks(tag, priceUsd);
  const photoUrl = piece?.photos.find((p) => p.imageKey === photo)?.url ?? piece?.photos[0]?.url ?? null;

  const write = useCallback(async (p: Piece, t: QuickTag, wp: boolean, avoid: string[]) => {
    setWriting(true);
    setError(null);
    if (avoid.length === 0) setLines([]);
    try {
      const d = await mk<{ lines: string[] }>('/api/marketing/quick/lines', { method: 'POST', body: { productId: p.id, tag: t, showPrice: priceOn(t, wp) && p.price.usd != null, avoid } });
      if (d.lines.length === 0) setError('The AI lines did not pass the checks this time. Try again, or type your own.');
      setLines(d.lines);
      // The first AI line fills the box only when the owner has not typed one.
      if (d.lines[0]) setLine((cur) => (cur.trim() ? cur : d.lines[0]));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not write lines.');
    } finally {
      setWriting(false);
    }
  }, []);

  // New lines whenever the piece, tag or price choice changes (the price changes what a line may say).
  const choose = (p: Piece) => {
    setPiece(p);
    setPhoto(p.photos[0]?.imageKey ?? null);
    setTag(p.suggested);
    setWantPrice(false);
    setLine('');
    setSent(null);
    setClipPhotos(p.photos.slice(0, 3).map((x) => x.imageKey));
    setAdPhotos(p.photos.slice(0, 1).map((x) => x.imageKey));
    setAdvert(null);
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    setClipUrl(null);
    void write(p, p.suggested, false, []);
  };
  // New AI lines for a new tag or price. A line the owner typed is kept (the checks under it say if it still fits);
  // only an AI line, which was written for the old choice, is cleared.
  const keepOrClear = () => setLine((cur) => (cur.trim() && !lines.includes(cur) ? cur : ''));
  const chooseTag = (t: QuickTag) => { setTag(t); keepOrClear(); if (piece) void write(piece, t, wantPrice, []); };
  const choosePrice = (on: boolean) => { setWantPrice(on); if (piece && priceOn(tag, on) !== priceOn(tag, wantPrice)) { keepOrClear(); void write(piece, tag, on, []); } };

  // A sent advert keeps Send off until a choice changes, so a second tap cannot make it again.
  const advertChoice = JSON.stringify([piece?.id, line.trim(), tag, wantPrice, goal, place, audience, dailyUsd, days, adPhotos]);
  const [advertSentFor, setAdvertSentFor] = useState<string | null>(null);
  const advertDone = advert !== null && advertSentFor === advertChoice;

  const makeMedia = async (kind: 'photo' | 'clip') => {
    if (!piece) return;
    setMedia(kind);
    setError(null);
    try {
      const res = await fetch('/api/marketing/quick/media', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productId: piece.id, tag, showPrice, line: check.line, kind, imageKeys: kind === 'clip' ? clipPhotos : [photo] }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `Something went wrong (${res.status}).`);
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? `vyra.${kind === 'clip' ? 'mp4' : 'jpg'}`;
      const url = URL.createObjectURL(await res.blob());
      if (kind === 'clip') {
        if (clipUrl) URL.revokeObjectURL(clipUrl);
        setClipUrl(url);
        setClipName(name);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make it.');
    } finally {
      setMedia(null);
    }
  };

  const loadCap = async (d: number, n: number) => {
    try {
      setCap((await mk<{ cap: AdvertCap }>(`/api/marketing/quick/advert/cap?dailyUsd=${d}&days=${n}`)).cap);
    } catch {
      setCap(null);
    }
  };
  const chooseMode = (m: 'post' | 'advert') => { setMode(m); if (m === 'advert') void loadCap(dailyUsd, days); };
  const chooseDaily = (d: number) => { setDailyUsd(d); setAdvert(null); void loadCap(d, days); };
  const chooseDays = (n: number) => { setDays(n); setAdvert(null); void loadCap(dailyUsd, n); };

  const sendAdvert = async () => {
    if (!piece || !photo) return;
    setSending(true);
    setError(null);
    try {
      const d = await mk<AdvertOutcome>('/api/marketing/quick/advert', { method: 'POST', body: { productId: piece.id, tag, showPrice, line: check.line, goal, where: place, audience, dailyUsd, days, imageKeys: adPhotos } });
      setAdvert(d);
      setAdvertSentFor(advertChoice);
      toast.success(d.already ? 'Already sent: this advert is waiting in Ads.' : d.submitted ? 'Advert sent for approval. It is paused and spends nothing yet.' : 'Advert saved as a draft.');
      void loadCap(dailyUsd, days);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make the advert.');
    } finally {
      setSending(false);
    }
  };

  const send = async () => {
    if (!piece || !photo) return;
    setSending(true);
    setError(null);
    try {
      const d = await mk<SendOutcome>('/api/marketing/quick/send', { method: 'POST', body: { productId: piece.id, tag, showPrice, line: check.line, channels: picked, imageKey: photo } });
      setSent(d);
      toast.success(d.already ? 'Already sent: it is waiting in Approvals.' : d.failed.length ? 'Sent for approval, with some places left as drafts.' : 'Sent for approval.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send.');
    } finally {
      setSending(false);
    }
  };

  const liveOff = !status?.live.env || !status?.live.settings;
  const channelState = (kind: string) => channels.find((c) => c.kind === kind)?.effectiveStatus ?? 'NOT_CONNECTED';
  const caption = composeCaption(preview, { line: check.line || 'Your line goes here.', link: preview === 'INSTAGRAM' ? null : shortLink(piece?.link ?? null), whatsapp: preview === 'FACEBOOK_PAGE' || preview === 'TELEGRAM' ? 'wa.me/…' : null });

  if (!pieces && !error) return <Loading />;

  return (
    <div className="pb-44 lg:pb-24" data-testid="quick-post">
      {liveOff && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" data-testid="quick-test-mode">
          Test mode: nothing is posted from this site. Sending makes posts that wait for your approval in <Link className="inline-link" href="/marketing/approvals">Approvals</Link>, and posting stays switched off.
        </p>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
      <div className="inline-flex rounded-full border border-slate-200 bg-white p-1" role="group" aria-label="Post or advert">
        {(['post', 'advert'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => chooseMode(m)} data-testid={`quick-mode-${m}`}
            className={`min-h-11 rounded-full px-4 text-sm font-medium ${mode === m ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>
            {m === 'post' ? 'Post it' : 'Advertise it'}
          </button>
        ))}
      </div>
      <Link href="/marketing/quick/connections" className="ml-auto inline-flex min-h-11 items-center text-sm text-brand-olive-700 underline" data-testid="quick-connections-link">
        Connections{channels.length > 0 && `: ready ${readyCount(channels).ready} of ${channels.length}`}
      </Link>
      </div>
      <ErrorNote message={error} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] items-start">
        <div className="grid gap-5 min-w-0">
          <Card>
            <h2 className="font-semibold mb-3">1. Choose the piece</h2>
            {pieces && pieces.length === 0 && <p className="text-sm text-slate-500">No published pieces with photos that are in stock or on pre-order.</p>}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-3">
              {pieces?.map((p) => {
                const sug = p.tags.find((t) => t.tag === p.suggested);
                return (
                  <button key={p.id} type="button" onClick={() => choose(p)} aria-pressed={piece?.id === p.id} data-testid={`quick-piece-${p.id}`}
                    className={`relative max-lg:min-h-11 text-left rounded-lg overflow-hidden border-2 bg-slate-50 ${piece?.id === p.id ? 'border-brand-olive-600' : 'border-transparent'}`}>
                    {piece?.id === p.id && <ChosenMark className="absolute right-1.5 top-1.5" />}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.photos[0].url} alt="" className="block w-full aspect-[4/5] object-cover object-top" />
                    <span className="block px-2 py-1.5 text-xs leading-tight">{p.name}{p.suggested !== 'NONE' && sug && <span className="block font-semibold text-brand-olive-700">{sug.label}</span>}</span>
                  </button>
                );
              })}
            </div>
            {piece && piece.photos.length > 1 && (
              <div className="mt-4">
                <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mb-2">Photo for the post</p>
                <div className="flex gap-2 overflow-x-auto">
                  {piece.photos.map((ph, i) => (
                    <button key={ph.imageKey} type="button" onClick={() => setPhoto(ph.imageKey)} aria-pressed={photo === ph.imageKey} aria-label={`Photo ${i + 1} of ${piece.photos.length}`} className={`max-lg:min-h-11 shrink-0 rounded border-2 ${photo === ph.imageKey ? 'border-brand-olive-600' : 'border-transparent'}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={ph.url} alt="" className="h-20 w-16 object-cover object-top rounded" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Card>

          {piece && (
            <Card>
              <h2 className="font-semibold mb-3">2. What are we saying?</h2>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mb-2">Tag</p>
              <div className="flex flex-wrap gap-2" data-testid="quick-tags">
                {piece.tags.filter((t) => t.allowed).map((t) => (
                  <button key={t.tag} type="button" onClick={() => chooseTag(t.tag)} aria-pressed={tag === t.tag} data-testid={`quick-tag-${t.tag}`} className={`${PILL} ${pillOn(tag === t.tag)}`}>
                    {t.label}
                  </button>
                ))}
              </div>
              <p className="text-sm text-slate-600 mt-2">{piece.tags.find((t) => t.tag === tag)?.reason}</p>
              {piece.tags.some((t) => !t.allowed && !NEEDS_DATA.includes(t.tag)) && (
                <p className="text-sm text-slate-500 mt-1" data-testid="quick-tags-not-offered">
                  Not offered for this piece: {piece.tags.filter((t) => !t.allowed && !NEEDS_DATA.includes(t.tag)).map((t) => `${t.label} (${t.reason.replace(/\.$/, '').toLowerCase()})`).join('; ')}.
                </p>
              )}
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-2">Show the price?</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={rule === 'never' || piece.price.usd == null} onClick={() => choosePrice(true)} aria-pressed={showPrice} data-testid="quick-price-on"
                  className={`${PILL} ${pillOn(showPrice)}`}>
                  Yes, show {piece.price.usd != null ? money(piece.price.usd) : 'the price'}
                </button>
                <button type="button" disabled={rule === 'always'} onClick={() => choosePrice(false)} aria-pressed={!showPrice} data-testid="quick-price-off"
                  className={`${PILL} ${pillOn(!showPrice)}`}>
                  No price
                </button>
              </div>
              <p className="text-sm text-slate-500 mt-2">
                {rule === 'never' ? `${TAG_DEFS[tag].label} never shows a price.` : rule === 'always' ? `${TAG_DEFS[tag].label} always shows the price.` : piece.price.reason ?? 'The price is the one on the website.'}
              </p>
            </Card>
          )}

          {piece && (
            <Card>
              <h2 className="font-semibold mb-1">3. Pick the line</h2>
              <p className="text-sm text-slate-500 mb-3">The AI writes three. Tap one, or change the words yourself.</p>
              <LiveMessage tone="done" className="text-sm text-slate-500">{writing ? 'Writing…' : null}</LiveMessage>
              <div className="grid gap-2" data-testid="quick-lines">
                {lines.map((l) => (
                  <button key={l} type="button" onClick={() => setLine(l)} aria-pressed={line === l}
                    className={`max-lg:min-h-11 text-left rounded-lg border px-3 py-2.5 ${line === l ? 'border-brand-olive-600 bg-brand-olive-50' : 'border-slate-200 bg-white'}`}>
                    <span className="flex items-start gap-2"><span className="font-medium">{l}</span>{line === l && <ChosenMark className="ml-auto mt-0.5" />}</span>
                  </button>
                ))}
              </div>
              <div className="mt-3"><button type="button" className="btn btn-secondary min-h-11" disabled={writing} onClick={() => piece && write(piece, tag, wantPrice, lines)} data-testid="quick-more">Write three more</button></div>
              <label className="block text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-1" htmlFor="quick-line">Your line</label>
              <input id="quick-line" className="input" value={line} maxLength={LINE_MAX + 20} onChange={(e) => setLine(e.target.value)} data-testid="quick-line-input" />
              <ul className="mt-2 grid gap-1 text-sm" data-testid="quick-checks">
                {line.trim() && check.ticks.map((t) => <li key={t.text} className={t.ok ? 'text-emerald-700' : 'text-amber-700'}>{t.ok ? '✓' : '!'} {t.text}</li>)}
                {line.trim() && check.problems.map((p) => <li key={p} className="text-rose-700">✗ {p}</li>)}
              </ul>
            </Card>
          )}

          {piece && mode === 'advert' && (
            <Card data-testid="quick-advert">
              <h2 className="font-semibold mb-1">4. The advert</h2>
              <p className="text-sm text-slate-500 mb-3">A Meta advert with this photo and line, the piece&apos;s name as the headline. It is made paused: nothing is spent until you approve it and press Start in <Link className="inline-link" href="/marketing/ads">Ads</Link>.</p>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mb-2">What is it for?</p>
              <div className="flex flex-wrap gap-2">
                {ADVERT_GOALS.map((g) => <button key={g} type="button" className={pill(goal === g)} aria-pressed={goal === g} onClick={() => { setGoal(g); setAdvert(null); }} data-testid={`quick-goal-${g}`}>{GOAL_DEFS[g].label}</button>)}
              </div>
              <p className="text-sm text-slate-500 mt-2">{GOAL_DEFS[goal].explain}</p>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-2">Where</p>
              <div className="flex flex-wrap gap-2">
                {ADVERT_PLACES.map((w) => <button key={w} type="button" className={pill(place === w)} aria-pressed={place === w} disabled={!PLACE_DEFS[w].available} title={PLACE_DEFS[w].reason} onClick={() => { setPlace(w); setAdvert(null); }} data-testid={`quick-place-${w}`}>{PLACE_DEFS[w].label}</button>)}
              </div>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-2">Photos</p>
              <p className="text-sm text-slate-500 mb-2">Pick 1 to {MAX_ADVERT_PHOTOS}. One makes a photo advert; two or more make an advert people swipe through, in the order you tap them.</p>
              <div className="flex gap-2 overflow-x-auto">
                {piece.photos.map((ph, i) => {
                  const on = adPhotos.includes(ph.imageKey);
                  return (
                    <button key={ph.imageKey} type="button" aria-pressed={on} onClick={() => { setAdvert(null); setAdPhotos((c) => (on ? (c.length > 1 ? c.filter((k) => k !== ph.imageKey) : c) : c.length < MAX_ADVERT_PHOTOS ? [...c, ph.imageKey] : c)); }}
                      className={`max-lg:min-h-11 relative shrink-0 rounded border-2 ${on ? 'border-brand-olive-600' : 'border-transparent opacity-60'}`} aria-label={`Photo ${i + 1} of ${piece.photos.length}`} data-testid="quick-ad-photo">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={ph.url} alt="" className="h-20 w-16 object-cover object-top rounded" />
                      {on && <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-brand-olive-700 text-[11px] font-bold text-white">{adPhotos.indexOf(ph.imageKey) + 1}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-2">Who sees it</p>
              <div className="grid gap-2">
                {AUDIENCE_PRESETS.map((a) => (
                  <button key={a} type="button" aria-pressed={audience === a} onClick={() => { setAudience(a); setAdvert(null); }} data-testid={`quick-audience-${a}`}
                    className={`max-lg:min-h-11 text-left rounded-lg border px-3 py-2.5 ${audience === a ? 'border-brand-olive-600 bg-brand-olive-50' : 'border-slate-200 bg-white'}`}>
                    <span className="flex items-center gap-2 font-medium">{PRESET_DEFS[a].label}{audience === a && <ChosenMark className="ml-auto" />}</span>
                    <span className="block text-sm text-slate-500">{PRESET_DEFS[a].explain}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-2">How much a day</p>
              <div className="flex flex-wrap gap-2">
                {DAILY_USD.map((d) => <button key={d} type="button" className={pill(dailyUsd === d)} aria-pressed={dailyUsd === d} onClick={() => chooseDaily(d)} data-testid={`quick-daily-${d}`}>{money(d)}</button>)}
              </div>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-4 mb-2">For how long</p>
              <div className="flex flex-wrap gap-2">
                {ADVERT_DAYS.map((n) => <button key={n} type="button" className={pill(days === n)} aria-pressed={days === n} onClick={() => chooseDays(n)} data-testid={`quick-days-${n}`}>{n} days</button>)}
              </div>
              <p className="mt-4 text-sm font-medium">At most {money(advertTotalUsd(dailyUsd, days))} in all ({money(dailyUsd)} a day for {days} days).</p>
              {cap && (
                <p className={`mt-2 rounded-lg px-3 py-2 text-sm ${cap.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`} data-testid="quick-cap">
                  {cap.ok ? (cap.months.length > 1 ? `✓ Fits the spending limit for ${listWords(cap.months.map(monthName))}. At least ${money(cap.remainingCents / 100)} of ${money(cap.capCents / 100)} a month is left.` : `✓ Fits the ${monthName(cap.month)} spending limit: ${money(cap.remainingCents / 100)} of ${money(cap.capCents / 100)} is left.`) : monthWords(cap.message ?? '')}
                  {!cap.ok && <> <Link className="inline-link" href="/marketing/settings">Settings</Link></>}
                </p>
              )}
            </Card>
          )}

          {piece && mode === 'post' && (
            <Card>
              <h2 className="font-semibold mb-1">4. Where should it go?</h2>
              <p className="text-sm text-slate-500 mb-3">Each one waits in <Link className="inline-link" href="/marketing/approvals">Approvals</Link> until you approve it.</p>
              <div className="grid gap-2" data-testid="quick-channels">
                {QUICK_CHANNELS.map((k) => {
                  const on = picked.includes(k);
                  const st = channelState(k);
                  return (
                    <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 ${on ? 'border-brand-olive-600 bg-brand-olive-50' : 'border-slate-200 bg-white'}`} data-testid={`quick-channel-${k}`}>
                      <input type="checkbox" className="h-5 w-5" checked={on} onChange={() => setPicked((p) => (on ? p.filter((x) => x !== k) : [...p, k]))} />
                      <span className="font-medium">{channelLabel(k)}</span>
                      <span className={`ml-auto text-sm ${isReady(st) ? 'text-emerald-700' : 'text-amber-800'}`}>
                        {st === 'MANUAL' ? 'You share it from your phone' : st === 'CONNECTED' ? 'Connected' : 'Not connected yet'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </Card>
          )}

          {piece && mode === 'post' && (
            <Card data-testid="quick-media">
              <h2 className="font-semibold mb-1">5. Photo and clip (optional)</h2>
              <p className="text-sm text-slate-500 mb-3">Both are made from your own photos, to download and post from your phone. The photo has the tag and the price on it. The clip has your line on it, with the price if it is on.</p>
              {(!line.trim() || check.problems.length > 0) && <p className="text-sm text-amber-800 mb-3" data-testid="quick-media-wait">Choose or type a line in step 3 first.</p>}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="btn btn-secondary min-h-11" disabled={!!media || !line.trim() || check.problems.length > 0} onClick={() => makeMedia('photo')} data-testid="quick-photo">
                  {media === 'photo' ? 'Making…' : 'Download photo with tag'}
                </button>
              </div>
              <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mt-5 mb-2">Slideshow clip for TikTok and Reels</p>
              <p className="text-sm text-slate-500 mb-2">Pick 1 to {MAX_CLIP_PHOTOS} photos ({clipPhotos.length} chosen, about {Math.round(clipSeconds(Math.max(1, clipPhotos.length)))} seconds). It is silent, so you can add a trending sound in TikTok or Instagram.</p>
              <div className="flex gap-2 overflow-x-auto mb-3">
                {piece.photos.map((ph, i) => {
                  const on = clipPhotos.includes(ph.imageKey);
                  return (
                    <button key={ph.imageKey} type="button" aria-pressed={on} onClick={() => setClipPhotos((c) => (on ? c.filter((k) => k !== ph.imageKey) : c.length < MAX_CLIP_PHOTOS ? [...c, ph.imageKey] : c))}
                      aria-label={`Photo ${i + 1} of ${piece.photos.length}`} className={`max-lg:min-h-11 relative shrink-0 rounded border-2 ${on ? 'border-brand-olive-600' : 'border-transparent opacity-60'}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={ph.url} alt="" className="h-20 w-16 object-cover object-top rounded" />
                      {on && <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-brand-olive-700 text-[11px] font-bold text-white">{clipPhotos.indexOf(ph.imageKey) + 1}</span>}
                    </button>
                  );
                })}
              </div>
              <button type="button" className="btn btn-secondary min-h-11" disabled={!!media || clipPhotos.length === 0 || !line.trim() || check.problems.length > 0} onClick={() => makeMedia('clip')} data-testid="quick-clip">
                {media === 'clip' ? 'Making the clip (about 20 seconds)…' : 'Make the clip'}
              </button>
              {clipUrl && (
                <div className="mt-3 grid gap-2 justify-items-start">
                  <video src={clipUrl} controls playsInline className="w-48 rounded-lg border border-slate-200" data-testid="quick-clip-video" />
                  <a href={clipUrl} download={clipName} className="btn btn-primary min-h-11 inline-flex items-center">Download clip</a>
                </div>
              )}
              <details className="mt-4 text-sm text-slate-600">
                <summary className="min-h-11 cursor-pointer py-2.5 font-medium">Which channels take photos and which take the clip</summary>
                <ul className="mt-2 grid gap-1">
                  {MEDIA_FORMATS.map(([ch, fmt]) => <li key={ch}><span className="font-medium">{ch}:</span> {fmt}</li>)}
                </ul>
              </details>
            </Card>
          )}
        </div>

        {piece && mode === 'advert' && (
          <Card className="lg:sticky lg:top-4">
            <h2 className="font-semibold mb-3">How the advert looks</h2>
            <div className="mx-auto max-w-sm rounded-2xl border border-slate-200 overflow-hidden bg-white shadow-sm" data-testid="quick-advert-preview">
              <div className="flex items-center gap-2 px-3 py-2.5"><span className="grid h-8 w-8 place-items-center rounded-full bg-slate-900 text-[10px] font-bold tracking-widest text-white">VYRA</span><span className="text-sm font-semibold leading-tight">VYRA<span className="block text-xs font-normal text-slate-500">Sponsored</span></span></div>
              <p className="px-3 pb-2 text-sm">{check.line || 'Your line goes here.'}</p>
              <div className={`flex gap-1 ${adPhotos.length > 1 ? 'overflow-x-auto snap-x' : ''}`}>
                {(adPhotos.length ? adPhotos : photo ? [photo] : []).map((k) => {
                  const u = piece.photos.find((p) => p.imageKey === k)?.url;
                  /* eslint-disable-next-line @next/next/no-img-element */
                  return u ? <img key={k} src={u} alt="" className={`block aspect-[4/5] object-cover object-top snap-start ${adPhotos.length > 1 ? 'w-4/5 shrink-0' : 'w-full'}`} /> : null;
                })}
              </div>
              <div className="flex items-center justify-between gap-3 bg-slate-50 px-3 py-2.5">
                <span className="min-w-0 text-sm font-semibold truncate">{piece.name}</span>
                <span className="shrink-0 rounded-md bg-slate-200 px-3 py-1.5 text-xs font-semibold">{CTA_LABEL[goal]}</span>
              </div>
            </div>
            <p className="mt-3 rounded-r-lg border-l-4 border-teal-700 bg-teal-50 px-3 py-2 text-sm text-slate-700">
              {goal === 'WEBSITE' ? `The button opens ${piece.link ? shortLink(piece.link) : 'the piece on your website'}, with a tracking tag so Results shows what the advert brought.` : goal === 'WHATSAPP' ? 'The button opens a WhatsApp chat with the shop.' : 'Meta shows it to as many people in the audience as the money allows.'} {adPhotos.length > 1 ? `${adPhotos.length} photos to swipe through, each with the same button. ` : ''}{PLACE_DEFS[place].label}. The photos go without the ribbon for now.
            </p>
          </Card>
        )}

        {piece && mode === 'post' && (
          <Card className="lg:sticky lg:top-4">
            <h2 className="font-semibold mb-3">How it looks</h2>
            <div className="flex flex-wrap gap-1.5 mb-3">
              {QUICK_CHANNELS.map((k) => (
                <button key={k} type="button" onClick={() => setPreview(k)} aria-pressed={preview === k} className={`${PILL} ${pillOn(preview === k)}`}>{channelLabel(k)}</button>
              ))}
            </div>
            <div className="mx-auto max-w-sm rounded-2xl border border-slate-200 overflow-hidden bg-white shadow-sm" data-testid="quick-preview">
              <div className="flex items-center gap-2 px-3 py-2.5"><span className="grid h-8 w-8 place-items-center rounded-full bg-slate-900 text-[10px] font-bold tracking-widest text-white">VYRA</span><span className="text-sm font-semibold">VYRA</span></div>
              {preview !== 'WHATSAPP_STATUS' && <p className="px-3 pb-2 text-sm whitespace-pre-line">{caption}</p>}
              {photoUrl && (
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl} alt="" className={`block w-full ${PREVIEW_FRAME[preview] ?? 'h-auto'}`} />
                  {marks.ribbon && <span className={`absolute left-0 top-3 px-3 py-1.5 text-[11px] font-semibold tracking-[0.14em] text-white ${RIBBON_CLASS[tag] ?? 'bg-slate-900'}`} data-testid="quick-ribbon">{marks.ribbon}</span>}
                  {marks.stamp && <span className="absolute bottom-3 right-3 rounded-full bg-white px-3.5 py-1.5 font-bold text-slate-900 shadow" data-testid="quick-stamp">{marks.stamp}</span>}
                  {preview === 'WHATSAPP_STATUS' && <p className="absolute inset-x-0 bottom-14 px-4 text-center text-lg font-semibold text-white drop-shadow">{check.line || 'Your line goes here.'}</p>}
                </div>
              )}
            </div>
            <p className="mt-3 rounded-r-lg border-l-4 border-teal-700 bg-teal-50 px-3 py-2 text-sm text-slate-700">
              {preview === 'INSTAGRAM' ? 'Links in an Instagram caption cannot be tapped, so it says "link in our bio".' : preview === 'WHATSAPP_STATUS' ? 'WhatsApp Status cannot be posted from here: you share the photo and words from your phone, then mark it as shared.' : 'The shop link and WhatsApp link go in for you, with a tag so Results shows which post brought the visit.'}
            </p>
          </Card>
        )}
      </div>

      {piece && (
        <div className="no-print fixed left-0 right-0 lg:left-64 bottom-[calc(72px+var(--safe-bottom,0px))] lg:bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-4px_12px_rgba(30,30,30,0.06)] backdrop-blur" data-testid="quick-send-bar">
          {mode === 'advert' ? (
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3">
              <div className="flex items-center gap-3">
                <LiveMessage tone="done" className="text-sm font-medium text-emerald-700" data-testid="quick-advert-sent">{advertDone && advert ? (advert.submitted ? <>Waiting for approval in <Link className="inline-link" href="/marketing/ads">Ads</Link>, paused</> : <>Saved as a draft in <Link className="inline-link" href="/marketing/ads">Ads</Link>: {advert.problem}</>) : null}</LiveMessage>
                <button type="button" className="btn btn-primary" disabled={sending || advertDone || !line.trim() || check.problems.length > 0 || (cap !== null && !cap.ok)} onClick={sendAdvert} data-testid="quick-advert-send">
                  {sending ? 'Sending…' : 'Send advert for approval'}
                </button>
              </div>
            </div>
          ) : (<>
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3">
            <div className="flex items-center gap-3">
              {!sent && <span className="text-sm text-slate-600">{picked.length === 0 ? 'Tick at least one place in step 4' : `${picked.length} ${picked.length === 1 ? 'place' : 'places'}`}</span>}
              <LiveMessage tone="done" className="text-sm font-medium text-emerald-700" data-testid="quick-sent">{sent ? <>Waiting in <Link className="inline-link" href="/marketing/approvals">Approvals</Link> ({sent.posts.length - sent.failed.length} of {sent.posts.length})</> : null}</LiveMessage>
              <button type="button" className="btn btn-primary" disabled={sending || picked.length === 0 || !line.trim() || check.problems.length > 0} onClick={send} data-testid="quick-send">
                {sending ? 'Sending…' : 'Send for approval'}
              </button>
            </div>
          </div>
          {sent && sent.failed.length > 0 && <ul className="mx-auto mt-2 max-w-6xl text-sm text-amber-800">{sent.failed.map((f) => <li key={f.channel}>{channelLabel(f.channel)}: {f.reason} It is saved as a draft.</li>)}</ul>}
          </>)}
        </div>
      )}
    </div>
  );
}
