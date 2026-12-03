import type {ReactNode} from 'react';
import {cn} from '../utils/cn';

export interface LtrTextProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly mono?: boolean;
  readonly as?: 'span' | 'p' | 'div' | 'code';
}

export function LtrText({
  children,
  className,
  mono = false,
  as: Component = 'span',
}: LtrTextProps) {
  return (
    <Component
      dir="ltr"
      style={{unicodeBidi: 'isolate'}}
      className={cn(
        mono ? 'font-mono tabular-nums' : 'font-en',
        'inline-block',
        className,
      )}
    >
      {children}
    </Component>
  );
}
