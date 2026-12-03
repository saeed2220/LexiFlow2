import type {ReactNode} from 'react';
import {cn} from '../utils/cn';

export type CardTone = 'ivory' | 'beige' | 'cream' | 'subtle';

export interface CardProps {
  readonly children: ReactNode;
  readonly tone?: CardTone;
  readonly className?: string;
}

const TONE_CLASSES: Record<CardTone, string> = {
  ivory: 'bg-ivory border-warm-border shadow-paper-card',
  beige: 'bg-beige border-warm-border shadow-sm',
  cream: 'bg-surface-low border-warm-border shadow-sm',
  subtle: 'bg-ivory/80 border-warm-border/80',
};

export function Card({children, tone = 'ivory', className}: CardProps) {
  return (
    <section
      className={cn(
        'rounded-2xl border p-4 sm:p-5',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </section>
  );
}
