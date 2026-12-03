import {FoundationPlaceholderContent} from '../../../shared';

export function VocabularyLibraryPage() {
  return (
    <FoundationPlaceholderContent
      titleFa="کتابخانه واژگان"
      titleEn="Vocabulary Library"
      phaseLabel="فاز ۲ و ۴ (در برنامه آینده)"
      icon="library_books"
      descriptionFa="مرور، جستجو، فیلتر بر اساس سطح CEFR و مشاهده جزئیات کامل واژگان و اصطلاحات."
      plannedCapabilities={[
        'ذخیره‌سازی محلی در IndexedDB با جستجوی فوری',
        'فیلتر بر اساس سطح CEFR، نوع واژه و وضعیت یادگیری',
        'نمایش تلفظ IPA، هم‌آیی‌ها و مثال‌های متنی',
        'صفحه جزئیات واژه و ویرایش یادداشت شخصی',
      ]}
    />
  );
}
