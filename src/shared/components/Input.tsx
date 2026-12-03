import {forwardRef, type InputHTMLAttributes, type ReactNode} from 'react';
import {cn} from '../utils/cn';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly label?: string;
  readonly labelAction?: ReactNode;
  readonly error?: string;
  readonly startIcon?: ReactNode;
  readonly endAdornment?: ReactNode;
  readonly ltr?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    id,
    label,
    labelAction,
    error,
    startIcon,
    endAdornment,
    ltr = false,
    className,
    ...props
  },
  ref,
) {
  return (
    <div className="flex flex-col gap-1.5">
      {(label || labelAction) && (
        <div className="flex items-center justify-between gap-2">
          {label && (
            <label
              htmlFor={id}
              className="text-xs font-semibold text-ink-variant"
            >
              {label}
            </label>
          )}
          {labelAction}
        </div>
      )}

      <div
        dir={ltr ? 'ltr' : undefined}
        style={ltr ? {unicodeBidi: 'isolate'} : undefined}
        className="relative flex items-center"
      >
        {startIcon && (
          <span className="pointer-events-none absolute start-3 flex items-center text-medium-brown">
            {startIcon}
          </span>
        )}
        <input
          ref={ref}
          id={id}
          dir={ltr ? 'ltr' : undefined}
          style={ltr ? {unicodeBidi: 'isolate'} : undefined}
          aria-invalid={Boolean(error)}
          className={cn(
            'w-full min-h-[48px] rounded-xl bg-ivory border text-ink-primary placeholder:text-ink-secondary/65 text-sm transition-colors focus:outline-none focus:ring-2 focus:ring-caramel/35',
            ltr ? 'font-en text-start' : 'font-sans',
            startIcon ? 'ps-10' : 'ps-3.5',
            endAdornment ? 'pe-10' : 'pe-3.5',
            error
              ? 'border-semantic-error focus:border-semantic-error'
              : 'border-warm-border focus:border-caramel',
            className,
          )}
          {...props}
        />
        {endAdornment && (
          <div className="absolute end-2.5 flex items-center">
            {endAdornment}
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-semantic-error">
          {error}
        </p>
      )}
    </div>
  );
});
