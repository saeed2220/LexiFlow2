import {useOnlineStatus} from '../hooks/useOnlineStatus';
import {MaterialIcon} from './MaterialIcon';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="w-full bg-warning-surface border-b border-semantic-warning/40 px-4 py-2 text-xs text-warning-ink flex items-center justify-center gap-2"
    >
      <MaterialIcon
        name="cloud_off"
        className="text-[18px] text-semantic-warning"
      />
      <span>اتصال اینترنت برقرار نیست — اپلیکیشن در حالت آفلاین در دسترس است.</span>
    </div>
  );
}
