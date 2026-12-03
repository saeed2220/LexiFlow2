import {usePWAInstall} from '../hooks/usePWAInstall';
import {cn} from '../utils/cn';
import {MaterialIcon} from './MaterialIcon';

export interface PWAInstallButtonProps {
  readonly className?: string;
}

export function PWAInstallButton({className}: PWAInstallButtonProps) {
  const {isInstallable, promptInstall} = usePWAInstall();

  if (!isInstallable) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={() => void promptInstall()}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-xs font-semibold transition-colors cursor-pointer',
        className,
      )}
    >
      <MaterialIcon name="download" className="text-[18px] text-primary-brown" />
      <span>نصب اپلیکیشن (PWA)</span>
    </button>
  );
}
