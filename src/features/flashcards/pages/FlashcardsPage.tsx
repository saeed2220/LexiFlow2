import {FoundationPlaceholderContent} from '../../../shared';

export function FlashcardsPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="فلش‌کارت‌ها"
      titleEn="Flashcards"
      phaseLabel="فاز ۴ (در برنامه آینده)"
      icon="style"
      descriptionFa="مرور متمرکز کارت‌های واژگان با نمایش دوزبانه، تلفظ و مثال‌های واقعی."
      plannedCapabilities={[
        'نمایش کارت دوطرفه با جداسازی دقیق انگلیسی و فارسی',
        'پخش تلفظ و نمایش آوانگاری IPA',
        'میانبرهای صفحه‌کلید در نسخه دسکتاپ',
        'اتصال به الگوریتم زمان‌بندی فاصله‌دار FSRS-6',
      ]}
    />
  );
}
