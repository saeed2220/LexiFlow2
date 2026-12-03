import {Route, Routes} from 'react-router-dom';
import {AnalyticsPage} from '../../features/analytics';
import {AuthGuestEntryPage} from '../../features/auth';
import {DashboardPage} from '../../features/dashboard';
import {DecksPage} from '../../features/decks';
import {FlashcardsPage} from '../../features/flashcards';
import {MediaImportPage, ProcessingQueuePage} from '../../features/media';
import {ReviewPage} from '../../features/review';
import {PrivacyArchitecturePage, SettingsPage} from '../../features/settings';
import {VocabularyLibraryPage} from '../../features/vocabulary';
import {APP_ROUTES} from '../../shared';
import {NotFoundPage} from '../../shared/pages/NotFoundPage';
import {BlankLayout} from '../layouts/BlankLayout';
import {DashboardShellLayout} from '../layouts/DashboardShellLayout';

export function AppRouter() {
  return (
    <Routes>
      <Route
        path={APP_ROUTES.ROOT}
        element={
          <BlankLayout mobileTitleEn="Sign In">
            <AuthGuestEntryPage />
          </BlankLayout>
        }
      />
      <Route
        path={APP_ROUTES.AUTH}
        element={
          <BlankLayout mobileTitleEn="Sign In">
            <AuthGuestEntryPage />
          </BlankLayout>
        }
      />
      <Route
        path={APP_ROUTES.PRIVACY}
        element={
          <BlankLayout mobileTitleEn="Privacy First">
            <PrivacyArchitecturePage />
          </BlankLayout>
        }
      />
      <Route
        path={APP_ROUTES.DASHBOARD}
        element={
          <DashboardShellLayout pageTitleFa="نمای کلی استودیو">
            <DashboardPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.IMPORT}
        element={
          <DashboardShellLayout pageTitleFa="مرکز بارگذاری محتوا">
            <MediaImportPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.QUEUE}
        element={
          <DashboardShellLayout pageTitleFa="صف پردازش محتوا">
            <ProcessingQueuePage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.LIBRARY}
        element={
          <DashboardShellLayout pageTitleFa="کتابخانه واژگان">
            <VocabularyLibraryPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.DECKS}
        element={
          <DashboardShellLayout pageTitleFa="مدیریت دسته‌ها">
            <DecksPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.FLASHCARDS}
        element={
          <DashboardShellLayout pageTitleFa="فلش‌کارت‌ها">
            <FlashcardsPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.REVIEW}
        element={
          <DashboardShellLayout pageTitleFa="مرور و تمرین هوشمند">
            <ReviewPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.ANALYTICS}
        element={
          <DashboardShellLayout pageTitleFa="پیشرفت و تحلیل یادگیری">
            <AnalyticsPage />
          </DashboardShellLayout>
        }
      />
      <Route
        path={APP_ROUTES.SETTINGS}
        element={
          <DashboardShellLayout pageTitleFa="تنظیمات و حریم خصوصی">
            <SettingsPage />
          </DashboardShellLayout>
        }
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
