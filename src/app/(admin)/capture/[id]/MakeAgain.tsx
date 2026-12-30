'use client';

// ZP-1666: why a photo is made again. Vyra's mistake is corrected free; another look is new work with its price on the button.
import { useEffect, useRef, useState } from 'react';
import { Field, send } from '@/components/websites-ui';
import { LiveMessage } from '@/components/LiveMessage';
import { WORDS_MAX, type Reason } from '@/lib/studio/again';
import { PHOTO_CREDITS } from '@/lib/studio/prices';

export function MakeAgain({ draftId, slot, photo, onClose, onDone }: { draftId: number; slot: number; photo: string | null; onClose: () => void; onDone: (draft: unknown) => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState<Reason>('error');
  const [words, setWords] = useState('');
  const [wrong, setWrong] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { const d = box.current; d?.showModal(); return () => d?.close(); }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setWrong(''); setError('');
    const r = await send<{ draft: unknown; field?: string }>(`/api/capture/${draftId}/regenerate`, 'POST', { slot, reason, words, agreed: reason === 'change' });
    setBusy(false);
    if (r.ok) return onDone(r.data.draft);
    if (r.data.field === 'words') { setWrong(r.data.error ?? ''); document.getElementById('again-words')?.focus(); } else setError(r.data.error || 'Could not do this. Try again.');
  };
  const choice = (value: Reason, title: string, text: string) => (
    <label className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 ${reason === value ? 'border-brand-olive bg-brand-olive-50' : 'border-slate-200 bg-white'}`}>
      <input type="radio" name="again-reason" value={value} checked={reason === value} onChange={() => { setReason(value); setWrong(''); }} className="mt-1 h-5 w-5 shrink-0" data-testid={`again-${value}`} />
      <span className="text-sm text-slate-800"><strong className="block text-slate-900">{title}</strong>{text}</span>
    </label>
  );
  return (
    <dialog ref={box} onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }} aria-labelledby="again-title" className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border-0 bg-white p-5 backdrop:bg-brand-ink/50" data-testid="again">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photo && <img src={photo} alt="The photo you have now" className="h-20 w-16 shrink-0 rounded-lg object-cover" />}
          <h2 id="again-title" className="m-0 text-lg font-semibold text-slate-900">Make this photo again</h2>
        </div>
        <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
          <legend className="sr-only">Why</legend>
          {choice('error', 'It is not like my product', 'Wrong colour, shape, part or detail. Free.')}
          {choice('change', 'I want another look', `The product is right, but I want it different. ${PHOTO_CREDITS} credits.`)}
        </fieldset>
        <Field id="again-words" label={reason === 'error' ? 'What is not right?' : 'What do you want?'} hint={reason === 'error' ? 'For example: the sleeves are too short.' : 'For example: a darker background.'} error={wrong}>
          <input id="again-words" aria-labelledby="again-words-label" className={`${wrong ? 'input-error' : 'input'} min-h-12`} value={words} maxLength={WORDS_MAX} onChange={(e) => { setWords(e.target.value); setWrong(''); }} />
        </Field>
        <LiveMessage tone="error" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</LiveMessage>
        <p className="m-0 text-sm text-slate-600">The photo you have now is replaced.</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" className="btn btn-secondary min-h-12" onClick={onClose} disabled={busy}>Keep it</button>
          <button type="submit" className="btn btn-primary min-h-12" disabled={busy} data-testid="again-go">{busy ? 'One moment…' : reason === 'error' ? 'Correct it, free' : `Use ${PHOTO_CREDITS} credits`}</button>
        </div>
      </form>
    </dialog>
  );
}
