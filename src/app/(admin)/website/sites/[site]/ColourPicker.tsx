'use client';

// ZP-975: the website's main colour and background, with a small sample that changes at once. Made for a phone first.
import { BACKGROUND_CHOICES, COLOUR_CHOICES, colourStyle, contrast, shadesOf, type SiteColours } from '@/lib/websites/colours';

export function ColourPicker({ name, sells, value, errors, onChange }: { name: string; sells: 'fashion' | 'other'; value: SiteColours; errors: Record<string, string>; onChange: (patch: Partial<SiteColours>) => void }) {
  const { mainColour, background } = value;
  const chosen = COLOUR_CHOICES.find((c) => c.value === mainColour);
  const changed = shadesOf(value).button !== mainColour;
  const problem = errors.mainColour || errors.background;
  return (
    <fieldset className="min-w-0" data-testid="site-colours-picker">
      <legend className="p-0 text-sm font-medium text-slate-700">Colours</legend>
      <p id="site-colour-now" className="m-0 mt-1 text-xs text-slate-500">Main colour: {chosen?.name ?? 'your own'}. Used for buttons, links and labels.</p>
      <div role="group" aria-labelledby="site-colour-now" className="mt-2 flex flex-wrap gap-x-1 gap-y-2 sm:gap-x-2">
        {COLOUR_CHOICES.map((c) => (
          <button key={c.value} type="button" aria-label={c.name} title={c.name} aria-pressed={c.value === mainColour} onClick={() => onChange({ mainColour: c.value })} className={`tap flex h-11 w-11 items-center justify-center rounded-full border-2 p-0.5 ${c.value === mainColour ? 'border-slate-900!' : 'border-transparent!'}`} data-testid={`colour-${c.value.slice(1)}`}>
            <span aria-hidden className="flex h-full w-full items-center justify-center rounded-full text-lg font-bold" style={{ backgroundColor: c.value, color: contrast(c.value, '#ffffff') >= 3 ? '#ffffff' : '#1e1e1e' }}>{c.value === mainColour && '✓'}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex min-h-11 items-center gap-3">
        <input id="site-colour-own" type="color" className="h-11 w-14 shrink-0 cursor-pointer rounded-md border border-slate-300 bg-white p-1" value={mainColour} onChange={(e) => onChange({ mainColour: e.target.value.toLowerCase() })} />
        <label htmlFor="site-colour-own" className="text-sm text-slate-700">Choose any other colour</label>
      </div>

      <p id="site-background-label" className="m-0 mt-3 text-sm font-medium text-slate-700">Background</p>
      <div role="group" aria-labelledby="site-background-label" className="mt-1.5 flex flex-wrap gap-2">
        {BACKGROUND_CHOICES.map((b) => (
          <button key={b.value} type="button" aria-pressed={b.value === background} onClick={() => onChange({ background: b.value })} className={`btn min-h-11 px-3 text-sm ${b.value === background ? 'btn-primary' : 'btn-secondary'}`} data-testid={`background-${b.value}`}>{b.name}</button>
        ))}
      </div>

      <div className="mt-4 rounded-md border border-slate-200 bg-brand-cream p-4 text-brand-ink" style={colourStyle(value)} role="img" aria-label="A sample of the website in these colours" data-testid="colour-sample">
        <p className="m-0 text-[11px] font-medium uppercase tracking-[0.18em] text-brand-olive-700">{name.trim() || 'Your website'}</p>
        <div className="mt-2 bg-brand-cream-50 p-3">
          <p className="m-0 flex flex-wrap items-center gap-2 font-serif text-xl font-semibold leading-tight">
            {sells === 'other' ? 'Example phone' : 'Example dress'}
            <span className="rounded-[2px] bg-brand-lime px-2 py-1 font-sans text-[10px] font-semibold uppercase leading-none tracking-[0.16em]">New</span>
          </p>
          <p className="m-0 mt-1 font-medium">$45</p>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="rounded-[2px] bg-brand-olive px-4 py-3 text-xs font-medium uppercase leading-none tracking-[0.16em] text-white">See details</span>
            <span className="text-sm text-brand-olive-700 underline">Read more</span>
          </div>
        </div>
      </div>
      <p className="m-0 mt-2 text-xs text-slate-500">
        {changed && 'White words are hard to read on this colour, so buttons use a darker shade of it. '}This is a sample. Customers see the new colours after you tap Save.
      </p>
      <p className="m-0 mt-1 text-xs text-rose-700" role="alert">{problem}</p>
    </fieldset>
  );
}
