import {cn} from '../utils/cn';

export interface SegmentedTabOption<T extends string> {
  readonly id: T;
  readonly label: string;
}

export interface SegmentedTabsProps<T extends string> {
  readonly options: ReadonlyArray<SegmentedTabOption<T>>;
  readonly value: T;
  readonly onChange: (nextValue: T) => void;
  readonly ariaLabel?: string;
  readonly className?: string;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className,
}: SegmentedTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'grid gap-1 rounded-xl bg-beige p-1 border border-warm-border',
        className,
      )}
      style={{gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))`}}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(option.id)}
            className={cn(
              'min-h-[44px] px-2.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/35',
              selected
                ? 'bg-primary-brown text-ivory shadow-sm'
                : 'text-ink-variant hover:text-ink-primary hover:bg-surface-high/60',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
