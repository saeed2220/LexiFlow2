import {FoundationPlaceholderContent} from '../../../shared';

export function AnalyticsPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="پیشرفت و تحلیل یادگیری"
      titleEn="Progress & Analytics"
      phaseLabel="فاز ۵ (در برنامه آینده)"
      icon="insights"
      descriptionFa="روند یادگیری روزانه، نرخ ماندگاری واژگان در حافظه و توزیع سطوح CEFR."
      plannedCapabilities={[
        'نمودار پیوستگی روزانه (Streak) و تحقق هدف روزانه',
        'تحلیل ماندگاری حافظه بر اساس داده‌های واقعی مرور',
        'توزیع واژگان بر پایه سطوح A1 تا C2',
        'گزارش هفتگی تمرین و مرور',
      ]}
    />
  );
}
