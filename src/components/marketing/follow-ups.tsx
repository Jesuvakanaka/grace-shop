'use client';
// ZP-1128 (MM-12): one follow-up line, shared by the Follow-ups page and the Overview card. Reminders only: there is
// no send button and no link that sends. One short permission phrase, never a phone number.
import React from 'react';
import Link from 'next/link';

export interface FollowUpItem { key: string; kind: string; id: number; title: string; who: string | null; permission: string | null; dueAt: string; status: string; note: string | null; href: string | null }

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Harare' }).format(new Date(iso));
export const dueWords = (it: FollowUpItem, now = new Date()) =>
  it.status === 'DONE' ? 'Done' : it.status === 'SKIPPED' ? 'Not needed' : new Date(it.dueAt).getTime() <= now.getTime() ? `Due ${day(it.dueAt)}` : `From ${day(it.dueAt)}`;

export function FollowUpLine({ it, busy, onClose }: { it: FollowUpItem; busy?: boolean; onClose?: (it: FollowUpItem, action: 'done' | 'skip') => void }) {
  const title = it.title;
  return (
    <li className="py-3" data-testid={`followup-${it.key}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-900">{it.href ? <Link href={it.href} className="underline decoration-slate-300 underline-offset-2">{title}</Link> : title}</p>
          <p className="text-xs text-slate-600">{[dueWords(it), it.permission, it.note].filter(Boolean).join(' · ')}</p>
        </div>
        {onClose && it.kind !== 'ENQUIRY' && it.status === 'OPEN' ? (
          <div className="flex gap-2 shrink-0">
            <button type="button" className="btn btn-secondary min-h-11 px-3 text-xs" disabled={busy} onClick={() => onClose(it, 'done')} data-testid={`followup-done-${it.id}`}>Done</button>
            <button type="button" className="btn btn-secondary min-h-11 px-3 text-xs" disabled={busy} onClick={() => onClose(it, 'skip')} data-testid={`followup-skip-${it.id}`}>Not needed</button>
          </div>
        ) : null}
      </div>
    </li>
  );
}
