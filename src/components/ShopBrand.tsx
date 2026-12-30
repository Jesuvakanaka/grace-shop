'use client';

import { useState } from 'react';
import { useBrand } from '@/components/BrandProvider';
import { brandInitial, isVyra } from '@/lib/brand';
import { publicSettingsImageUrl } from '@/lib/site-settings/dto';

/* eslint-disable @next/next/no-img-element -- static brand SVGs and small public logo pictures, no optimisation needed */

/** The shop's logo, or its first letter when it has none or the picture does not load. Decorative: the name is always next to it. */
export function ShopLogo({ size, className = '' }: { size: number; className?: string }) {
  const brand = useBrand();
  const src = publicSettingsImageUrl(brand.logoKey);
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) return <img ref={(img) => { if (img?.complete && !img.naturalWidth) setFailed(src); }} onError={() => setFailed(src)} src={src} alt="" width={size} height={size} style={{ width: size, height: size }} className={`shrink-0 object-contain ${className}`} />;
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.5 }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-brand-olive font-medium leading-none text-white ${className.replace('bg-white', '')}`}
    >
      {brandInitial(brand)}
    </span>
  );
}

/** The back office's small logo. */
export function OfficeMark({ size, className }: { size: number; className: string }) {
  if (isVyra(useBrand())) return <img src="/brand/vyra-mark.svg" alt="" width={size} height={size} className={className} />;
  return <ShopLogo size={size} />;
}

/** The sign-in page's logo and name. */
export function LoginBrand() {
  const brand = useBrand();
  if (isVyra(brand)) {
    return <img src="/brand/vyra-lockup.svg" alt="" width={236} height={204} className="mx-auto w-48 sm:w-56 h-auto" />;
  }
  return (
    <div aria-hidden="true" className="flex flex-col items-center gap-4">
      <ShopLogo size={88} />
      <span className="text-3xl font-medium text-slate-900 text-balance break-words">{brand.name}</span>
    </div>
  );
}
