'use client';

// ZP-975: small parts shared by the owner's website screens.
import { useRef, useState, type ReactNode } from 'react';
import { LiveMessage } from '@/components/LiveMessage';
import { ProductPicture } from '@/components/ProductPicture';
import { imageKeyFromImageUrl } from '@/lib/storefront-model';
import { imageUrlForKey, isValidImageKey } from '@/lib/storage/keys';

export type Reply<T> = { ok: boolean; status: number; data: T & { error?: string; fieldErrors?: Record<string, string> } };

export async function send<T>(url: string, method = 'GET', body?: unknown): Promise<Reply<T>> {
  try {
    const res = await fetch(url, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0, data: { error: 'No connection. Check your internet and try again.' } as Reply<T>['data'] };
  }
}

export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label id={`${id}-label`} htmlFor={id} className="text-sm font-medium text-slate-700">{label}</label>
      {children}
      {hint && !error && <span className="text-xs text-slate-500">{hint}</span>}
      <LiveMessage tone="error" className="text-xs text-rose-700" data-testid={`error-${id}`}>{error}</LiveMessage>
    </div>
  );
}

export function Picture({ imageKey, size, alt = '' }: { imageKey: string | null | undefined; size: number; alt?: string }) {
  if (imageKey && isValidImageKey(imageKey)) return <ProductPicture src={imageUrlForKey(imageKey)} alt={alt} size={size} className="rounded-md border border-slate-200" />;
  return <div className="shrink-0 rounded-md border border-dashed border-slate-300 bg-brand-cream-50" style={{ width: size, height: size }} aria-hidden />;
}

/** A button that takes or chooses a picture, uploads it and hands back its key. */
export function UploadButton({ label, testId, onDone, onError, onBusy }: { label: string; testId: string; onDone: (key: string) => void; onError: (message: string) => void; onBusy: (busy: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    onBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      const key = res.ok ? imageKeyFromImageUrl(data.url) : null;
      if (key) onDone(key);
      else onError(data.error || 'The picture could not be uploaded. Try again.');
    } catch {
      onError('The picture could not be uploaded. Check your internet and try again.');
    } finally {
      setBusy(false);
      onBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <>
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : label}</button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label={label} data-testid={testId} onChange={(e) => upload(e.target.files?.[0])} />
    </>
  );
}

export const priceLabel = (price: number | null): string => (price === null ? 'Ask for the price' : `$${price.toFixed(2)}`);

export function OwnersOnly() {
  return (
    <div className="p-4 md:p-6">
      <div className="card max-w-lg">
        <p className="font-semibold text-slate-900">Owners only</p>
        <p className="mt-1 text-sm text-slate-600">Only the owner can change the websites.</p>
      </div>
    </div>
  );
}
