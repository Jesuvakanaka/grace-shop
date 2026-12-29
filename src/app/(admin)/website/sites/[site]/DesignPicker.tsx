'use client';

// ZP-1673: how the website is laid out. Two small drawings in the website's own colours, made for a phone first.
import type { ReactNode } from 'react';
import type { Design } from '@/lib/brand';
import { colourStyle, type SiteColours } from '@/lib/websites/colours';

const DESIGNS: { value: Design; name: string; text: string }[] = [
  { value: 'immersive', name: 'Immersive', text: 'One big photo fills the screen. Customers swipe to the next. Good for clothes and fashion.' },
  { value: 'technology', name: 'Technology', text: 'A search box, categories, and a page with every detail of a product. Good for phones and electronics.' },
  { value: 'classic', name: 'Classic', text: 'A large photo at the top, then tall photos in rows and a page for each product. Good for clothes, shoes, bags and things for the home.' },
];

export function DesignPicker({ value, saved, inPlan, colours, error, onChange }: { value: Design; saved: Design; inPlan: readonly Design[]; colours: SiteColours; error?: string; onChange: (design: Design) => void }) {
  const goneAfter = value !== saved && !inPlan.includes(saved);
  return (
    <fieldset className="min-w-0" data-testid="site-design">
      <legend className="p-0 text-sm font-medium text-slate-700">Design</legend>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {DESIGNS.map((d) => (
          <button key={d.value} type="button" aria-pressed={d.value === value} onClick={() => onChange(d.value)} data-testid={`design-${d.value}`} className={`tap flex min-h-11 items-start gap-3 rounded-lg border-2 bg-white p-3 text-left ${d.value === value ? 'border-slate-900!' : 'border-slate-200!'}`}>
            <span aria-hidden className="block w-[72px] shrink-0 overflow-hidden rounded-md border border-slate-200" style={colourStyle(colours)}>{DRAWINGS[d.value]}</span>
            <span className="min-w-0">
              <span className="block font-semibold text-slate-900">{d.name}{d.value === value && ' ✓'}</span>
              <span className="mt-0.5 block text-sm text-slate-600">{d.text}</span>
              {!inPlan.includes(d.value) && <span className="mt-1 block text-sm font-medium text-amber-800">{d.value === saved ? 'You have this design now. It is part of the Plus plan.' : 'Part of the Plus plan. You can look at it with your products first.'}</span>}
            </span>
          </button>
        ))}
      </div>
      <p className="m-0 mt-2 text-xs text-slate-500">Your products, prices and photos stay the same. {goneAfter ? 'To change back later you need the Plus plan.' : 'You can change back at any time.'}</p>
      <p className="m-0 mt-1 text-xs text-rose-700" role="alert">{error}</p>
    </fieldset>
  );
}

const ink = 'var(--color-brand-ink)', cream = 'var(--color-brand-cream)', main = 'var(--color-brand-olive)', shade = 'var(--color-brand-cream-300)';

const Immersive = () => (
  <svg viewBox="0 0 72 120" className="block w-full">
    <rect width="72" height="120" fill={shade} />
    <path d="M29 24l4 8h6l4-8 6 4-6 16 10 44H19l10-44-6-16z" fill={main} />
    <rect width="72" height="12" fill={ink} opacity=".25" />
    <rect x="26" y="4.500" width="20" height="3" rx="1.500" fill="#fff" />
    <rect y="94" width="72" height="26" fill={ink} opacity=".55" />
    <rect x="6" y="100" width="34" height="4" rx="2" fill="#fff" />
    <rect x="6" y="108" width="16" height="4" rx="2" fill="#fff" />
    <circle cx="62" cy="72" r="4" fill="#fff" /><circle cx="62" cy="84" r="4" fill="#fff" />
  </svg>
);

const Technology = () => (
  <svg viewBox="0 0 72 120" className="block w-full">
    <rect width="72" height="120" fill={cream} />
    <rect x="6" y="5" width="22" height="3.500" rx="1.700" fill={ink} />
    <rect x="6" y="14" width="60" height="10" rx="3" fill="#fff" stroke={ink} strokeOpacity=".3" />
    <circle cx="59" cy="19" r="2.200" fill="none" stroke={ink} />
    {[6, 27, 48].map((x) => <rect key={x} x={x} y="29" width="18" height="7" rx="2" fill={main} />)}
    {[[6, 42], [38, 42], [6, 82], [38, 82]].map(([x, y]) => (
      <g key={`${x}-${y}`}>
        <rect x={x} y={y} width="28" height="24" rx="2.500" fill="#fff" />
        <rect x={x + 10} y={y + 4} width="8" height="16" rx="1.500" fill={ink} opacity=".7" />
        <rect x={x} y={y + 27} width="22" height="2.500" rx="1.200" fill={ink} opacity=".5" />
        <rect x={x} y={y + 31.500} width="12" height="2.500" rx="1.200" fill={ink} />
      </g>
    ))}
  </svg>
);

const Classic = () => (
  <svg viewBox="0 0 72 120" className="block w-full">
    <rect width="72" height="120" fill={cream} />
    <rect x="22" y="5" width="28" height="3.500" rx="1.700" fill={ink} />
    <rect y="13" width="72" height="46" fill={shade} />
    <path d="M30 20l3 4h6l3-4 5 3-5 9 6 27H24l6-27-5-9z" fill={main} />
    <rect x="14" y="64" width="44" height="4" rx="2" fill={ink} />
    <rect x="24" y="72" width="24" height="7" fill={main} />
    {[6, 38].map((x) => (
      <g key={x}>
        <rect x={x} y="86" width="28" height="26" fill={shade} />
        <rect x={x} y="115" width="18" height="2.500" rx="1.200" fill={ink} opacity=".6" />
      </g>
    ))}
  </svg>
);

const DRAWINGS: Record<Design, ReactNode> = { immersive: <Immersive />, technology: <Technology />, classic: <Classic /> };
