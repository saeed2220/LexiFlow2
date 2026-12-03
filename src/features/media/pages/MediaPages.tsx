import {FoundationPlaceholderContent} from '../../../shared';

export function MediaImportPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="مرکز بارگذاری محتوا"
      titleEn="Import Center"
      phaseLabel="فاز ۲ و ۳ (در برنامه آینده)"
      icon="add_circle"
      descriptionFa="وارد کردن متن، زیرنویس‌های SRT/VTT، لینک‌های دارای زیرنویس و پخش محلی رسانه بدون ارسال فایل به سرور."
      plannedCapabilities={[
        'پردازش فایل‌های زیرنویس TXT، SRT و VTT در مرورگر',
        'پخش صوت و ویدیوی محلی بدون آپلود به سرور',
        'اتصال به صف استخراج هوشمند واژگان متنی',
        'تنظیم سطوح CEFR و جلوگیری از تکرار واژگان',
      ]}
    />
  );
}

export function ProcessingQueuePage() {
  return (
    <FoundationPlaceholderContent
      titleFa="صف پردازش محتوا"
      titleEn="Processing Queue"
      phaseLabel="فاز ۳ (در برنامه آینده)"
      icon="hourglass_top"
      descriptionFa="مشاهده وضعیت استخراج و غنی‌سازی واژگان از متن‌ها و زیرنویس‌های واردشده."
      plannedCapabilities={[
        'پیگیری گام‌به‌گام اعتبارسنجی متن و استخراج واژگان',
        'مدیریت تلاش مجدد و حذف موارد از صف',
        'هدایت مستقیم به دسته واژگان ساخته‌شده',
        'نمایش آمار واژگان و اصطلاحات استخراج‌شده',
      ]}
    />
  );
}
