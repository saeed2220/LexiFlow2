import type {ReactNode} from 'react';
import {cn} from '../utils/cn';
import {MaterialIcon} from './MaterialIcon';

export type NoticeTone = 'info' | 'success' | 'warning' | 'error';

export interface StateNoticeProps {
  readonly tone?: NoticeTone;
  readonly title?: string;
  readonly message: string;
  readonly action?: ReactNode;
  readonly className?: string;
}

const TONE_MAP: Record<
  NoticeTone,
  {container: string; icon: string; iconColor: string}
> = {
  info: {
    container: 'bg-beige/80 border-warm-border text-ink-primary',
    icon: 'info',
    iconColor: 'text-medium-brown',
  },
  success: {
    container: 'bg-success-surface border-semantic-success/35 text-success-ink',
    icon: 'check_circle',
    iconColor: 'text-semantic-success',
  },
  warning: {
    container: 'bg-warning-surface border-semantic-warning/40 text-warning-ink',
    icon: 'schedule',
    iconColor: 'text-semantic-warning',
  },
  error: {
    container:
      'bg-error-container border-semantic-error/45 text-on-error-container',
    icon: 'error',
    iconColor: 'text-error-strong',
  },
};

export function StateNotice({
  tone = 'info',
  title,
  message,
  action,
  className,
}: StateNoticeProps) {
  const styles = TONE_MAP[tone];

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-xl border p-3.5 flex items-start justify-between gap-3',
        styles.container,
        className,
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <MaterialIcon
          name={styles.icon}
          filled={tone === 'success'}
          className={cn('text-[20px] mt-0.5', styles.iconColor)}
        />
        <div className="flex flex-col gap-0.5 min-w-0">
          {title && <p className="text-xs font-bold">{title}</p>}
          <p className="text-xs leading-relaxed opacity-95">{message}</p>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
