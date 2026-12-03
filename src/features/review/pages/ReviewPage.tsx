import {FoundationPlaceholderContent} from '../../../shared';

export function ReviewPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="مرور و تمرین هوشمند"
      titleEn="Review & Practice"
      phaseLabel="فاز ۴ (در برنامه آینده)"
      icon="quiz"
      descriptionFa="تمرین یادآوری فعال و زمان‌بندی مرور واژگان بر اساس حافظه بلندمدت با FSRS-6."
      plannedCapabilities={[
        'ارزیابی چهارسطحی (دوباره، سخت، خوب، آسان)',
        'محاسبه فواصل مرور با موتور FSRS-6 در لایه دامنه',
        'خلاصه پایان جلسه مرور و میزان یادآوری',
        'تمرین‌های یادآوری در بافت جمله',
      ]}
    />
  );
}
