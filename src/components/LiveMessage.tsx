'use client';

import type { HTMLAttributes, ReactNode } from 'react';

type Props = {
  /** 'error' is read out at once (role="alert"); 'done' is read out when the reader is free (role="status"). */
  tone: 'error' | 'done';
  children?: ReactNode;
  className?: string;
} & Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'className' | 'children'>;

/**
 * A message after save, send, refuse or a failure. The box stays in the page while it is empty, so a screen
 * reader hears each new message: a live region added together with its words is often not read out. Empty, it
 * is hidden and takes no room.
 */
export function LiveMessage({ tone, children, className, ...rest }: Props) {
  const has = children !== null && children !== undefined && children !== false && children !== '';
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={has ? className : 'sr-only'} {...(has ? rest : {})}>
      {has ? children : null}
    </div>
  );
}
