'use client';
// ZP-1131 Quick post: the simple marketing tab. Choose the piece, say what we are saying (tag, price on or off),
// pick one of three AI lines or type your own, tick where it goes, send for approval. The caption under the line,
// the price and the tag ribbon all come from code and the product, never from the AI.
// Screen rules (Michael, 28 Nov): clean, plain words, nothing only in a hover, 44px touch targets on phones.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/Toast';
import { mk, type ChannelItem } from '@/components/marketing/api';
import { Card, ErrorNote, Loading, useHubStatus } from '@/components/marketing/parts';
import { LINE_MAX, QUICK_CHANNELS, TAG_DEFS, checkLine, composeCaption, money, photoMarks, priceOn, type QuickChannel, type QuickTag, type TagOption } from '@/lib/marketing/quick';
import { channelLabel } from '@/lib/marketing/ui';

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
interface SendOutcome { contentId: number; posts: { id: number; channelKind: string; status: string }[]; failed: { channel: string; reason: string }[]; already: boolean }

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
    void write(p, p.suggested, false, []);
  };
  // New AI lines for a new tag or price. A line the owner typed is kept (the checks under it say if it still fits);
  // only an AI line, which was written for the old choice, is cleared.
  const keepOrClear = () => setLine((cur) => (cur.trim() && !lines.includes(cur) ? cur : ''));
  const chooseTag = (t: QuickTag) => { setTag(t); keepOrClear(); if (piece) void write(piece, t, wantPrice, []); };
  const choosePrice = (on: boolean) => { setWantPrice(on); if (piece && priceOn(tag, on) !== priceOn(tag, wantPrice)) { keepOrClear(); void write(piece, tag, on, []); } };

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
          Test mode: nothing is posted from this site. Sending makes posts that wait for your approval in <Link className="underline" href="/marketing/approvals">Approvals</Link>, and posting stays switched off.
        </p>
      )}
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
                    className={`text-left rounded-lg overflow-hidden border-2 bg-slate-50 ${piece?.id === p.id ? 'border-brand-olive-600' : 'border-transparent'}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.photos[0].url} alt="" className="block w-full aspect-[4/5] object-cover" />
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
                    <button key={ph.imageKey} type="button" onClick={() => setPhoto(ph.imageKey)} aria-pressed={photo === ph.imageKey} aria-label={`Photo ${i + 1} of ${piece.photos.length}`} className={`shrink-0 rounded border-2 ${photo === ph.imageKey ? 'border-brand-olive-600' : 'border-transparent'}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={ph.url} alt="" className="h-20 w-16 object-cover rounded" />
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
              {writing && <p className="text-sm text-slate-500" role="status">Writing…</p>}
              <div className="grid gap-2" data-testid="quick-lines">
                {lines.map((l) => (
                  <button key={l} type="button" onClick={() => setLine(l)} aria-pressed={line === l}
                    className={`text-left rounded-lg border px-3 py-2.5 ${line === l ? 'border-brand-olive-600 bg-brand-olive-50' : 'border-slate-200 bg-white'}`}>
                    <span className="font-medium">{l}</span>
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

          {piece && (
            <Card>
              <h2 className="font-semibold mb-1">4. Where should it go?</h2>
              <p className="text-sm text-slate-500 mb-3">Each one waits in <Link className="underline" href="/marketing/approvals">Approvals</Link> until you approve it.</p>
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
        </div>

        {piece && (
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
                  <img src={photoUrl} alt="" className={`block w-full object-cover ${preview === 'WHATSAPP_STATUS' ? 'aspect-[9/16]' : 'aspect-[4/5]'}`} />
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
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3">
            <div className="flex items-center gap-3">
              {!sent && <span className="text-sm text-slate-600">{picked.length === 0 ? 'Tick at least one place in step 4' : `${picked.length} ${picked.length === 1 ? 'place' : 'places'}`}</span>}
              {sent && <span className="text-sm font-medium text-emerald-700" aria-live="polite" data-testid="quick-sent">Waiting in <Link className="underline" href="/marketing/approvals">Approvals</Link> ({sent.posts.length - sent.failed.length} of {sent.posts.length})</span>}
              <button type="button" className="btn btn-primary" disabled={sending || picked.length === 0 || !line.trim() || check.problems.length > 0} onClick={send} data-testid="quick-send">
                {sending ? 'Sending…' : 'Send for approval'}
              </button>
            </div>
          </div>
          {sent && sent.failed.length > 0 && <ul className="mx-auto mt-2 max-w-6xl text-sm text-amber-800">{sent.failed.map((f) => <li key={f.channel}>{channelLabel(f.channel)}: {f.reason} It is saved as a draft.</li>)}</ul>}
        </div>
      )}
    </div>
  );
}
