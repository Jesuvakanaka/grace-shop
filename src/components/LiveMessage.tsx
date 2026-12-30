'use client';

import { useEffect, useRef, type HTMLAttributes, type ReactNode } from 'react';

type Props = {
  /** 'error' is read out at once (role="alert"); 'done' is read out when the reader is free (role="status"). */
  tone: 'error' | 'done';
  children?: ReactNode;
  className?: string;
  /** Scroll the message into view when it appears: for long forms whose button is far below it on a phone. */
  reveal?: boolean;
} & Omit<HTMLAttributes<HTMLDivElement>, 'role' | 'className' | 'children'>;

/**
 * A message after save, send, refuse or a failure. The box stays in the page while it is empty, so a screen
 * reader hears each new message: a live region added together with its words is often not read out. Empty, it
 * is hidden and takes no room.
 */
export function LiveMessage({ tone, children, className, reveal = false, ...rest }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const has = children !== null && children !== undefined && children !== false && children !== '';
  useEffect(() => {
    if (reveal && has) box.current?.scrollIntoView({ block: 'nearest' });
  }, [reveal, has, children]);
  return (
    <div ref={box} role={tone === 'error' ? 'alert' : 'status'} className={has ? (reveal ? `scroll-mt-20 ${className ?? ''}` : className) : 'sr-only'} {...(has ? rest : {})}>
      {has ? children : null}
    </div>
  );
}
