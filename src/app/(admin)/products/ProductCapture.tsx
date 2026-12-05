'use client';
// ZP-1129: "Help me complete this product" inside Add and Edit Product (OWNER only).
// The assistant (prompt 1A) looks at the photos and what is recorded, and asks up to five questions a round. Answers
// are saved as they are given, so leaving and coming back (or another device) carries on where it stopped. Nothing
// becomes a product fact until the owner reviews it below. If the assistant fails, every field can still be filled
// by hand.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ProductPicture } from '@/components/ProductPicture';
import type { CaptureDto, ChartPoint, ChartRow } from '@/lib/products/capture';
import { DONT_KNOW, OTHER, fieldKey } from '@/lib/products/capture-model';
import { LiveMessage } from '@/components/LiveMessage';

type Draft = { values: string[]; otherText: string };
const SOURCE_LABEL: Record<string, string> = { ORIGINAL: 'Photo of the actual piece', GENERATED: 'AI-generated image', UNKNOWN: 'Not said yet' };
const STATUS_LABEL: Record<string, string> = { CONFIRMED: 'Confirmed', SUPERSEDED: 'Replaced' };
const METHOD_LABEL: Record<string, string> = { flat_width: 'Flat width', circumference: 'All the way round', length: 'Length' };
export const pretty = (field: string) => {
  const img = /^image_source\.img_(\d+)$/.exec(field);
  if (img) return `Photo ${img[1]}: where it came from`;
  const t = field.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._]+/g, ' ').trim().toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

async function call(productId: number, body?: Record<string, unknown>): Promise<CaptureDto> {
  const res = await fetch(`/api/products/${productId}/capture`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data.capture as CaptureDto;
}

export function ProductCapture({ productId, startOpen = false, focusField = null, onFactsChanged }: { productId: number; startOpen?: boolean; focusField?: string | null; onFactsChanged?: () => void }) {
  const [open, setOpen] = useState(startOpen || Boolean(focusField));
  const [c, setC] = useState<CaptureDto | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [review, setReview] = useState<Record<number, { accept: boolean | null; value: string; replace: boolean }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [manual, setManual] = useState<{ field: string; value: string; replace: boolean }>({ field: focusField ?? '', value: '', replace: false });

  // A "Confirm <detail>" link from Marketing: the first load offers what the form holds now for that field (when it has
  // no confirmed fact yet), so confirming it as it is takes one press of Save fact.
  const prefilled = useRef(false);
  const load = useCallback(() => {
    call(productId).then((d) => {
      setC(d);
      if (!focusField || prefilled.current) return;
      prefilled.current = true;
      const key = fieldKey(focusField);
      const v = d.formValues?.[key] ?? d.formValues?.[focusField];
      if (v && !d.facts.some((f) => f.status === 'CONFIRMED' && f.field === key)) setManual((m) => (m.field === focusField && m.value === '' ? { ...m, value: v } : m));
    }).catch((e) => setError(e instanceof Error ? e.message : 'Could not load.'));
  }, [productId, focusField]);
  useEffect(() => { if (open) load(); }, [open, load]);
  useEffect(() => {
    if (!focusField || !c) return;
    const el = document.getElementById(`capture-field-${fieldKey(focusField)}`) ?? document.getElementById('capture-manual-value');
    el?.scrollIntoView({ block: 'center' });
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.focus();
  }, [focusField, c]);

  const run = async (label: string, fn: () => Promise<CaptureDto>, done?: string) => {
    setBusy(label); setError(null); setNote(null);
    try { const next = await fn(); setC(next); if (done) setNote(done); return next; }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); load(); return null; }
    finally { setBusy(null); }
  };

  /** Save every answer typed so far, then ask for the next round. Saved answers survive a failed round. */
  const continueRound = () => run('round', async () => {
    for (const q of c?.openQuestions ?? []) {
      const d = drafts[q.id];
      if (!d || (d.values.length === 0 && !d.otherText.trim())) continue;
      await call(productId, { action: 'answer', questionId: q.id, values: q.answerType === 'text' && !d.values.includes(DONT_KNOW) ? [] : d.values, otherText: d.otherText.trim() || null });
    }
    setDrafts({});
    return call(productId, { action: 'round' });
  });

  const saveReview = () => run('review', async () => {
    const decisions = Object.entries(review).filter(([, r]) => r.accept !== null).map(([i, r]) => ({ index: Number(i), accept: r.accept, value: r.value, replace: r.replace }));
    const next = await call(productId, { action: 'review', decisions });
    setReview({});
    onFactsChanged?.();
    return next;
  }, 'Saved. Confirmed facts are listed below with where they came from.');

  if (!open) {
    return (
      <div className="rounded-lg border border-brand-olive-200 bg-brand-olive-50 p-4" data-testid="capture-closed">
        <p className="font-medium text-slate-900">Help me complete this product</p>
        <p className="text-sm text-slate-600 mt-1">The assistant looks at the photos and what you have filled in, then asks a few short questions. You review every answer before it is saved. Nothing is published.</p>
        <button type="button" className="btn btn-primary mt-3 min-h-12" onClick={() => setOpen(true)} data-testid="capture-open">Help me complete this product</button>
      </div>
    );
  }
  if (!c) return <p className="text-sm text-slate-500" data-testid="capture-loading">{error ?? 'Loading…'}</p>;

  const out = c.output;
  const current = c.facts.filter((f) => f.status === 'CONFIRMED');
  const history = c.facts.filter((f) => f.status !== 'CONFIRMED');
  const pending = out?.proposedUpdates.map((p, i) => ({ ...p, i })).filter((p) => p.decision === 'PENDING' || p.decision === 'CONFLICT') ?? [];
  const measurementsDeferred = c.deferredFields.includes('measurements');

  return (
    <section className="space-y-5 rounded-lg border border-slate-200 p-4" data-testid="capture-panel" aria-label="Help me complete this product">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-slate-900">Help me complete this product</h3>
          <p className="text-xs text-slate-500">Round {c.round}. {c.status === 'LATER' ? 'You chose to finish later; carry on any time.' : 'Answers are saved as you go.'}</p>
        </div>
        <button type="button" className="btn btn-ghost text-sm" onClick={() => run('later', () => call(productId, { action: 'state', status: 'LATER' }), 'Saved as a draft. Come back any time, on any device.')} disabled={busy !== null} data-testid="capture-later">Finish later</button>
      </div>

      <LiveMessage tone="error" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" data-testid="capture-error">{error}</LiveMessage>
      {!error && c.error ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="capture-last-error">{c.error}</p> : null}
      <LiveMessage tone="done" className="rounded-lg border border-brand-olive-200 bg-brand-olive-50 px-3 py-2 text-sm text-brand-olive-700" data-testid="capture-note">{note}</LiveMessage>

      {/* Photos: the owner says where each came from. The assistant never decides it from looks. */}
      <div>
        <p className="label">Photos the assistant will look at</p>
        {c.images.length === 0 ? <p className="text-sm text-slate-500">No photo yet. Add one above (or in the Website section) for better questions. The assistant can still help from what you typed.</p> : (
          <ul className="grid gap-3 sm:grid-cols-2" data-testid="capture-photos">
            {c.images.map((img) => (
              <li key={img.id} className="flex gap-3 rounded-lg border border-slate-200 p-2">
                {img.url ? <ProductPicture src={img.url} alt="" size={64} className="h-16 w-16 shrink-0 rounded" /> : null}
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-slate-500">Photo {img.id}{img.isPrimary ? ' · main' : ''}</p>
                  <select className="input mt-1 w-full text-sm" value={img.source} aria-label={`Where photo ${img.id} came from`} onChange={(e) => run('image', () => call(productId, { action: 'image', imageId: img.id, source: e.target.value }))} data-testid={`capture-source-${img.id}`}>
                    {Object.entries(SOURCE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1 text-xs text-slate-500">An AI-generated image can suggest questions, but never proves how the piece is made, its measurements or its fit.</p>
      </div>

      {out ? (
        <div className="space-y-2" data-testid="capture-seen">
          <p className="label">What the assistant sees (not confirmed)</p>
          <p className="text-sm text-slate-700">{out.visibleSummary}</p>
          {out.observations.length ? <ul className="list-disc pl-5 text-sm text-slate-600">{out.observations.map((o, i) => <li key={i}>{pretty(o.field)}: {o.suggestedValue} <span className="text-xs text-slate-400">(from photo {o.imageIds.map((x) => x.slice(4)).join(', ')}, unconfirmed)</span></li>)}</ul> : null}
        </div>
      ) : null}

      {/* Questions of this round */}
      {c.openQuestions.length > 0 ? (
        <div className="space-y-4" data-testid="capture-questions">
          <p className="label">Questions ({c.openQuestions.length})</p>
          {c.openQuestions.map((q) => {
            const d = drafts[q.id] ?? { values: [], otherText: '' };
            const set = (next: Partial<Draft>) => setDrafts((all) => ({ ...all, [q.id]: { ...d, ...next } }));
            const toggle = (v: string, exclusive: boolean) => {
              if (q.answerType === 'single_select') return set({ values: [v] });
              const on = d.values.includes(v);
              const opt = q.options.filter((o) => o.exclusive).map((o) => o.value);
              set({ values: on ? d.values.filter((x) => x !== v) : exclusive ? [v] : [...d.values.filter((x) => !opt.includes(x)), v] });
            };
            return (
              <fieldset key={q.id} className="rounded-lg border border-slate-200 p-3" id={`capture-field-${q.field}`} data-testid="capture-question">
                <legend className="px-1 font-medium text-slate-900">{q.question}</legend>
                <p className="text-xs text-slate-500 mb-2">{q.whyItMatters}</p>
                {q.answerType === 'text' ? (
                  <div className="space-y-2">
                    <input className="input w-full" value={d.otherText} disabled={d.values.includes(DONT_KNOW)} onChange={(e) => set({ otherText: e.target.value, values: [] })} aria-label={q.question} data-testid={`capture-text-${q.id}`} />
                    <label className="flex min-h-12 items-center gap-2 text-sm"><input type="checkbox" checked={d.values.includes(DONT_KNOW)} onChange={(e) => set({ values: e.target.checked ? [DONT_KNOW] : [], otherText: '' })} /> I don’t know yet</label>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {q.options.map((o) => (
                      <label key={o.value} className="flex min-h-12 items-center gap-2 text-sm">
                        <input type={q.answerType === 'single_select' ? 'radio' : 'checkbox'} name={`q${q.id}`} checked={d.values.includes(o.value)} onChange={() => toggle(o.value, o.exclusive)} data-testid={`capture-option-${q.id}-${o.value}`} />
                        {o.label}
                      </label>
                    ))}
                    {d.values.includes(OTHER) ? <input className="input w-full" placeholder="Describe" value={d.otherText} onChange={(e) => set({ otherText: e.target.value })} aria-label="Other answer" data-testid={`capture-other-${q.id}`} /> : null}
                  </div>
                )}
                <button type="button" className="mt-2 text-xs text-slate-500 link-btn" onClick={() => run('defer', () => call(productId, { action: 'defer', questionId: q.id }))} data-testid={`capture-defer-${q.id}`}>I’ll add this later</button>
              </fieldset>
            );
          })}
        </div>
      ) : null}

      {out && out.evidenceRequests.length > 0 ? (
        <div data-testid="capture-evidence">
          <p className="label">Would help (only if you can)</p>
          <ul className="space-y-2 text-sm text-slate-700">
            {out.evidenceRequests.filter((r) => !c.deferredFields.includes(`evidence.${r.kind}`)).map((r, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2">
                <span>{r.request}. <span className="text-slate-500">{r.reason}</span></span>
                <button type="button" className="text-xs text-slate-500 link-btn" onClick={() => run('defer', () => call(productId, { action: 'defer', field: `evidence.${r.kind}` }))}>Later</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary min-h-12" onClick={continueRound} disabled={busy !== null || c.busy} data-testid="capture-continue">
          {busy === 'round' || c.busy ? 'Looking…' : c.round === 0 ? 'Start' : c.error ? 'Try again' : 'Continue'}
        </button>
        {c.stage !== 'measurements' ? (
          <>
            <button type="button" className="btn btn-secondary min-h-12" onClick={() => run('stage', () => call(productId, { action: 'state', stage: 'measurements' }))} disabled={busy !== null} data-testid="capture-measure">Enter measurements now</button>
            {!measurementsDeferred ? <button type="button" className="btn btn-ghost min-h-12" onClick={() => run('defer', () => call(productId, { action: 'defer', field: 'measurements' }), 'Measurements later: the assistant will not ask for them again.')} disabled={busy !== null} data-testid="capture-measure-later">Measurements later</button> : <span className="self-center text-xs text-slate-500">Measurements: later</span>}
          </>
        ) : <button type="button" className="btn btn-ghost min-h-12" onClick={() => run('stage', () => call(productId, { action: 'state', stage: 'questions' }))} disabled={busy !== null}>Back to questions</button>}
      </div>
      {out && c.openQuestions.length === 0 && c.round > 0 && !c.error ? <p className="text-sm text-slate-600" data-testid="capture-no-questions">No more useful questions right now. Review what to save below, or come back when you have more photos or details.</p> : null}

      {c.stage === 'measurements' ? <SizeCharts c={c} productId={productId} onSaved={setC} /> : null}

      {/* Review: nothing is a fact until the owner accepts it here. */}
      {pending.length > 0 ? (
        <div className="space-y-3" data-testid="capture-review">
          <p className="label">Check before saving</p>
          {pending.map((p) => {
            const r = review[p.i] ?? { accept: null, value: p.value, replace: false };
            const set = (next: Partial<typeof r>) => setReview((all) => ({ ...all, [p.i]: { ...r, ...next } }));
            const existing = current.find((f) => f.field === fieldKey(p.field));
            return (
              <div key={p.i} className={`rounded-lg border p-3 ${p.decision === 'CONFLICT' ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`} data-testid="capture-proposal">
                <p className="text-xs uppercase text-slate-500">{pretty(p.field)}</p>
                <input className="input mt-1 w-full" value={r.value} onChange={(e) => set({ value: e.target.value })} aria-label={`Value for ${pretty(p.field)}`} />
                <p className="mt-1 text-xs text-slate-500">From your answer {p.sourceAnswerId.slice(4)}{p.replacesFactId ? `; replaces confirmed fact ${p.replacesFactId.slice(5)}` : ''}.</p>
                {(existing && existing.value !== r.value) || p.decision === 'CONFLICT' ? (
                  <label className="mt-2 flex min-h-12 items-center gap-2 text-sm text-amber-800">
                    <input type="checkbox" checked={r.replace || Boolean(p.replacesFactId)} disabled={Boolean(p.replacesFactId)} onChange={(e) => set({ replace: e.target.checked })} data-testid="capture-replace" />
                    {existing ? <>This replaces “{existing.value}”. The old value stays in the history.</> : <>This replaces what is typed on the product form.</>}
                  </label>
                ) : null}
                {p.decision === 'CONFLICT' ? <p className="mt-1 text-sm text-amber-800">Not saved: this differs from the confirmed value. Tick replace if it is a correction.</p> : null}
                <div className="mt-2 flex gap-2">
                  <button type="button" className={`btn min-h-12 ${r.accept === true ? 'btn-primary' : 'btn-secondary'}`} onClick={() => set({ accept: true })} data-testid="capture-accept">Correct</button>
                  <button type="button" className={`btn min-h-12 ${r.accept === false ? 'btn-primary' : 'btn-ghost'}`} onClick={() => set({ accept: false })}>Leave out</button>
                </div>
              </div>
            );
          })}
          <button type="button" className="btn btn-primary min-h-12" onClick={saveReview} disabled={busy !== null || !Object.values(review).some((r) => r.accept !== null)} data-testid="capture-save-review">Save checked facts</button>
        </div>
      ) : null}

      {/* Confirmed facts with history, and manual capture that works without AI. */}
      <div data-testid="capture-facts">
        <p className="label">Confirmed facts</p>
        {current.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
          <ul className="divide-y divide-slate-100 text-sm">
            {current.map((f) => (
              <li key={f.id} className="py-2" id={`capture-field-${f.field}`}>
                <span className="text-slate-500">{pretty(f.field)}:</span> <span className="text-slate-900">{f.value}</span>
                <span className="ml-1 text-xs text-slate-400">({f.source === 'SELLER_ANSWER' ? `your answer ${f.sourceAnswerId}` : 'typed by you'}{f.replacesFactId ? `, replaced fact ${f.replacesFactId}` : ''}{f.productField ? ', also on the product form' : ''})</span>
                <button type="button" className="ml-2 text-xs link-btn text-slate-500" onClick={() => setManual({ field: f.field, value: f.value, replace: true })}>Correct</button>
              </li>
            ))}
          </ul>
        )}
        {history.length > 0 ? (
          <details className="mt-1"><summary className="cursor-pointer text-xs text-slate-500">History ({history.length})</summary>
            <ul className="text-xs text-slate-500">{history.map((f) => <li key={f.id}><s>{pretty(f.field)}: {f.value}</s> · {STATUS_LABEL[f.status] ?? f.status}{f.supersededAt ? ` ${new Date(f.supersededAt).toLocaleDateString('en-GB')}` : ''}</li>)}</ul>
          </details>
        ) : null}
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <input className="input" placeholder="Field, e.g. lining" value={manual.field} onChange={(e) => setManual({ ...manual, field: e.target.value })} aria-label="Fact field" data-testid="capture-manual-field" />
          <input className="input" placeholder="Value" id="capture-manual-value" value={manual.value} onChange={(e) => setManual({ ...manual, value: e.target.value })} aria-label="Fact value" data-testid="capture-manual-value" />
          <button type="button" className="btn btn-secondary min-h-12" disabled={busy !== null || !manual.field.trim() || !manual.value.trim()} onClick={async () => { const r = await run('fact', () => call(productId, { action: 'fact', ...manual }), 'Saved.'); if (r) { setManual({ field: '', value: '', replace: false }); onFactsChanged?.(); } }} data-testid="capture-manual-save">Save fact</button>
        </div>
        {manual.replace ? <p className="mt-1 text-xs text-slate-500">Saving replaces the current value; the old one stays in the history.</p> : null}
      </div>

      {out && out.remainingUnknowns.length > 0 ? (
        <div data-testid="capture-unknowns">
          <p className="label">Not known yet</p>
          <ul className="list-disc pl-5 text-sm text-slate-600">
            {out.remainingUnknowns.map((u, i) => <li key={i}>{pretty(u.field)} ({u.status}){u.claimToAvoid ? `: posts will not say “${u.claimToAvoid}”` : ''}</li>)}
          </ul>
          <p className="mt-1 text-xs text-slate-500">You can save and publish the draft without these. Only the specific claims above are held back.</p>
        </div>
      ) : null}
      {out && out.conflicts.length > 0 ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" data-testid="capture-conflicts">
          {out.conflicts.map((x, i) => <p key={i}>{pretty(x.field)}: {x.explanation}</p>)}
        </div>
      ) : null}
    </section>
  );
}

/** AC06: the measurement step. One chart per kind, variant and batch; each size keeps its own values. */
function SizeCharts({ c, productId, onSaved }: { c: CaptureDto; productId: number; onSaved: (c: CaptureDto) => void }) {
  const instructions = c.output?.measurementInstructions ?? [];
  const blank = () => ({
    chartId: null as number | null, kind: 'GARMENT', provenance: 'SELLER_MEASURED', unit: 'cm', variant: '', batch: '',
    points: (instructions.length ? instructions.map((m) => ({ key: fieldKey(m.measurement), name: m.measurement, method: m.method, from: null, to: null, state: null })) : [{ key: 'bust', name: 'Bust', method: 'flat_width', from: null, to: null, state: null }]) as ChartPoint[],
    rows: [{ size: 'S', values: {} }] as ChartRow[],
  });
  const [edit, setEdit] = useState<ReturnType<typeof blank> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!edit) return;
    setError(null);
    try {
      const { chartId, ...rest } = edit;
      const res = await fetch(`/api/products/${productId}/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'chart', chartId, ...rest }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save the chart.');
      onSaved(data.capture); setEdit(null);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the chart.'); }
  };
  return (
    <div className="space-y-3" data-testid="capture-measurements" id="capture-field-measurements">
      <p className="label">Measurements</p>
      {instructions.length > 0 ? (
        <ul className="space-y-1 text-sm text-slate-700" data-testid="capture-instructions">
          {instructions.map((m, i) => <li key={i}><span className="font-medium">{m.measurement}</span> ({METHOD_LABEL[m.method] ?? m.method}, {m.unit}): {m.instructions}</li>)}
        </ul>
      ) : <p className="text-sm text-slate-500">Press Continue for measuring guidance for this piece, or enter a chart you already have.</p>}
      {c.sizeCharts.map((ch) => (
        <div key={ch.id} className="overflow-x-auto rounded-lg border border-slate-200 p-2" data-testid="capture-chart">
          <p className="text-xs text-slate-500">{ch.kind === 'GARMENT' ? 'Garment measurements' : 'Body measurements'} · {ch.provenance === 'SELLER_MEASURED' ? 'measured by you' : 'from the supplier'} · {ch.unit}{ch.variant ? ` · ${ch.variant}` : ''}{ch.batch ? ` · batch ${ch.batch}` : ''}</p>
          <table className="mt-1 text-sm"><thead><tr><th className="pr-3 text-left">Size</th>{ch.points.map((p) => <th key={p.key} className="pr-3 text-left">{p.name}</th>)}</tr></thead>
            <tbody>{ch.rows.map((r) => <tr key={r.size}><td className="pr-3">{r.size}</td>{ch.points.map((p) => <td key={p.key} className="pr-3">{r.values[p.key] ?? '–'}</td>)}</tr>)}</tbody></table>
          <button type="button" className="text-xs link-btn text-slate-500" onClick={() => setEdit({ chartId: ch.id, kind: ch.kind, provenance: ch.provenance, unit: ch.unit, variant: ch.variant ?? '', batch: ch.batch ?? '', points: ch.points, rows: ch.rows })}>Edit</button>
        </div>
      ))}
      {!edit ? <button type="button" className="btn btn-secondary min-h-12" onClick={() => setEdit(blank())} data-testid="capture-chart-add">Add a size chart</button> : (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="capture-chart-edit">
          <div className="grid gap-2 sm:grid-cols-3">
            <select className="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })} aria-label="Chart kind"><option value="GARMENT">Garment measurements</option><option value="BODY">Body measurements</option></select>
            <select className="input" value={edit.provenance} onChange={(e) => setEdit({ ...edit, provenance: e.target.value })} aria-label="Who measured"><option value="SELLER_MEASURED">Measured by me</option><option value="SUPPLIER_PROVIDED">From the supplier</option></select>
            <select className="input" value={edit.unit} onChange={(e) => setEdit({ ...edit, unit: e.target.value })} aria-label="Unit"><option value="cm">cm</option><option value="in">inches</option></select>
            <input className="input" placeholder="Variant (optional)" value={edit.variant} onChange={(e) => setEdit({ ...edit, variant: e.target.value })} aria-label="Variant" />
            <input className="input" placeholder="Supplier batch (optional)" value={edit.batch} onChange={(e) => setEdit({ ...edit, batch: e.target.value })} aria-label="Batch" />
          </div>
          <div className="space-y-1">
            {edit.points.map((p, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-4">
                <input className="input" value={p.name} onChange={(e) => setEdit({ ...edit, points: edit.points.map((x, j) => j === i ? { ...x, name: e.target.value, key: fieldKey(e.target.value) } : x) })} aria-label="Measurement name" />
                <select className="input" value={p.method} onChange={(e) => setEdit({ ...edit, points: edit.points.map((x, j) => j === i ? { ...x, method: e.target.value as ChartPoint['method'] } : x) })} aria-label="Method">{Object.entries(METHOD_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                <input className="input" placeholder="From (e.g. armpit seam)" value={p.from ?? ''} onChange={(e) => setEdit({ ...edit, points: edit.points.map((x, j) => j === i ? { ...x, from: e.target.value } : x) })} aria-label="Start point" />
                <input className="input" placeholder="To" value={p.to ?? ''} onChange={(e) => setEdit({ ...edit, points: edit.points.map((x, j) => j === i ? { ...x, to: e.target.value } : x) })} aria-label="End point" />
              </div>
            ))}
            <button type="button" className="text-xs link-btn text-slate-500" onClick={() => setEdit({ ...edit, points: [...edit.points, { key: '', name: '', method: 'length', from: null, to: null, state: null }] })}>Add a measurement</button>
          </div>
          <div className="overflow-x-auto">
            <table className="text-sm"><thead><tr><th className="pr-2 text-left">Size</th>{edit.points.map((p, i) => <th key={i} className="pr-2 text-left">{p.name}</th>)}</tr></thead>
              <tbody>{edit.rows.map((r, ri) => (
                <tr key={ri}>
                  <td className="pr-2"><input className="input w-20" value={r.size} onChange={(e) => setEdit({ ...edit, rows: edit.rows.map((x, j) => j === ri ? { ...x, size: e.target.value } : x) })} aria-label="Size" /></td>
                  {edit.points.map((p) => <td key={p.key} className="pr-2"><input className="input w-20" inputMode="decimal" value={r.values[p.key] ?? ''} onChange={(e) => setEdit({ ...edit, rows: edit.rows.map((x, j) => j === ri ? { ...x, values: { ...x.values, [p.key]: e.target.value === '' ? null : Number(e.target.value) } } : x) })} aria-label={`${r.size} ${p.name}`} /></td>)}
                </tr>
              ))}</tbody></table>
            <button type="button" className="text-xs link-btn text-slate-500" onClick={() => setEdit({ ...edit, rows: [...edit.rows, { size: '', values: {} }] })}>Add a size</button>
          </div>
          <p className="text-xs text-slate-500">Leave a box blank when you have not measured it. Blank is shown as not known, never as 0.</p>
          <LiveMessage tone="error" className="text-sm text-rose-700">{error}</LiveMessage>
          <div className="flex gap-2"><button type="button" className="btn btn-primary min-h-12" onClick={save} data-testid="capture-chart-save">Save chart</button><button type="button" className="btn btn-ghost min-h-12" onClick={() => setEdit(null)}>Cancel</button></div>
        </div>
      )}
    </div>
  );
}
