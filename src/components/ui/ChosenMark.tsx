/**
 * A tick on the option that is chosen, so the choice is not shown by a coloured border alone. The button
 * itself says "pressed" to a screen reader (aria-pressed), so the tick is hidden from it.
 */
export function ChosenMark({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-olive-700 text-xs font-bold text-white ${className}`} data-testid="chosen-mark">
      ✓
    </span>
  );
}
