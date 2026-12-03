import {FoundationPlaceholderContent} from '../../../shared';

export function DecksPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="مدیریت دسته‌ها"
      titleEn="Deck Management"
      phaseLabel="فاز ۲ (در برنامه آینده)"
      icon="folder_copy"
      descriptionFa="سازمان‌دهی واژگان در دسته‌های موضوعی و منابعی که از ویدیو، پادکست یا متن وارد شده‌اند."
      plannedCapabilities={[
        'ایجاد، ویرایش و بایگانی دسته‌های واژگان',
        'نمایش تعداد کارت‌های جدید و نیازمند مرور',
        'خروجی گرفتن و پشتیبان‌گیری محلی از دسته‌ها',
        'شروع جلسه فلش‌کارت اختصاصی هر دسته',
      ]}
    />
  );
}
