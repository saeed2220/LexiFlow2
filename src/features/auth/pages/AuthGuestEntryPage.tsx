import {AuthFormCard} from '../components/AuthFormCard';
import {EditorialWelcomeCard} from '../components/EditorialWelcomeCard';
import {GuestConversionPreviewCard} from '../components/GuestConversionPreviewCard';
import {GuestEntryCard} from '../components/GuestEntryCard';

export function AuthGuestEntryPage() {
  return (
    <div className="flex flex-col w-full gap-5">
      <EditorialWelcomeCard />
      <AuthFormCard />
      <GuestEntryCard />
      <GuestConversionPreviewCard />
    </div>
  );
}
