'use client';

// The week of opening hours, for the shop (Site settings) and for a website with its own.
import { LiveMessage } from '@/components/LiveMessage';
import { useHasWebsites } from '@/components/WebsiteTabs';
import { DAYS, DAY_LABELS, type Day, type OpeningHours } from '@/lib/site-settings/schema';

export type DayForm = { closed: boolean; open: string; close: string };
export type WeekForm = Record<Day, DayForm>;

const DEFAULT_DAY: DayForm = { closed: false, open: '09:00', close: '17:00' };

/** An always-complete week. */
export function weekForm(hours: OpeningHours | null): WeekForm {
  const week = {} as WeekForm;
  for (const d of DAYS) {
    const h = hours?.[d];
    week[d] = !h ? { ...DEFAULT_DAY } : h.closed ? { ...DEFAULT_DAY, closed: true } : { closed: false, open: h.open, close: h.close };
  }
  return week;
}

export const weekHours = (week: WeekForm): OpeningHours =>
  Object.fromEntries(DAYS.map((d) => [d, week[d].closed ? { closed: true } : { closed: false, open: week[d].open, close: week[d].close }])) as OpeningHours;

export function HoursFields({ shown, week, errors, onDay, onHide }: {
  shown: boolean;
  week: WeekForm;
  errors: Record<string, string>;
  onDay: (day: Day, patch: Partial<DayForm>) => void;
  onHide: () => void;
}) {
  // A website's own page is narrower; the single shop's settings keep the room they had.
  const tight = useHasWebsites() ? '0.5rem' : undefined;
  return (
    <fieldset className="min-w-0 space-y-2" data-testid="opening-hours">
      <legend className="text-sm font-medium text-slate-700 mb-1">Opening hours</legend>
      {!shown && <p className="text-xs text-slate-500">Not shown on the website yet. Change any day to set the hours.</p>}
      {errors.openingHours && (
        <p className="text-xs text-rose-700" role="alert">
          {errors.openingHours}
        </p>
      )}
      {DAYS.map((d) => {
        const h = week[d];
        const err = errors[`openingHours.${d}`];
        return (
          <div key={d} className="border-b border-slate-100 pb-2 last:border-0" data-testid={`hours-${d}`}>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <span className="w-24 text-sm font-medium text-slate-800">{DAY_LABELS[d]}</span>
              <label className="flex items-center gap-1.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={h.closed}
                  onChange={(e) => onDay(d, { closed: e.target.checked })}
                  data-testid={`hours-${d}-closed`}
                />
                Closed
              </label>
              {!h.closed && (
                <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
                  <input
                    type="time"
                    aria-label={`${DAY_LABELS[d]} opens`}
                    className={err ? 'input-error' : 'input'}
                    style={{ width: '8.5rem', minWidth: 0, flexShrink: 1, paddingInline: tight }}
                    value={h.open}
                    onChange={(e) => onDay(d, { open: e.target.value })}
                    data-testid={`hours-${d}-open`}
                  />
                  <span className="text-slate-500">–</span>
                  <input
                    type="time"
                    aria-label={`${DAY_LABELS[d]} closes`}
                    className={err ? 'input-error' : 'input'}
                    style={{ width: '8.5rem', minWidth: 0, flexShrink: 1, paddingInline: tight }}
                    value={h.close}
                    onChange={(e) => onDay(d, { close: e.target.value })}
                    data-testid={`hours-${d}-close`}
                  />
                </div>
              )}
            </div>
            <LiveMessage tone="error" className="text-xs text-rose-700 mt-1" data-testid={`error-hours-${d}`}>{err}</LiveMessage>
          </div>
        );
      })}
      {shown && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onHide} data-testid="hours-clear">
          Hide opening hours
        </button>
      )}
    </fieldset>
  );
}
