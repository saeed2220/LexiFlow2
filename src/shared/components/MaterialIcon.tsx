import type {CSSProperties} from 'react';
import {cn} from '../utils/cn';

export interface MaterialIconProps {
  readonly name: string;
  readonly className?: string;
  readonly filled?: boolean;
  readonly ariaHidden?: boolean;
}

export function MaterialIcon({
  name,
  className,
  filled = false,
  ariaHidden = true,
}: MaterialIconProps) {
  const style: CSSProperties | undefined = filled
    ? {fontVariationSettings: "'FILL' 1"}
    : undefined;

  return (
    <span
      aria-hidden={ariaHidden}
      className={cn('material-symbols-outlined', className)}
      style={style}
    >
      {name}
    </span>
  );
}
