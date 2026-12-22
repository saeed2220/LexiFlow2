import {Link} from 'react-router-dom';
import type {
  TranscriptLifecycleState,
  VocabularyEntryDto,
  VocabularyOccurrenceDetailDto,
} from '../../../application';
import {
  APP_ROUTES,
  Button,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
} from '../../../shared';
import {CATEGORY_LABELS_FA} from '../../learning/learningViewHelpers';
import {formatTranscriptTimestampMs} from '../../media/transcriptImportHelpers';
import {buildQueueTranscriptNavigationUrl} from '../../media/transcriptReaderHelpers';

export interface VocabularyDetailPanelProps {
  readonly selectedEntry: VocabularyEntryDto | null;
  readonly occurrenceDetails: readonly VocabularyOccurrenceDetailDto[];
  readonly isLoadingOccurrences: boolean;
  readonly occurrenceLoadErrorFa: string | null;
  readonly onRetryOccurrences: () => void;
  readonly onClose: () => void;
}

function getTranscriptStateLabelFa(
  state: TranscriptLifecycleState | null,
): string {
  switch (state) {
    case 'active':
      return 'نسخه فعال';
    case 'historical':
      return 'نسخه تاریخی';
    case 'archived':
      return 'رونوشت بایگانی‌شده';
    case null:
      return '';
  }
}

export function VocabularyDetailPanel({
  selectedEntry,
  occurrenceDetails,
  isLoadingOccurrences,
  occurrenceLoadErrorFa,
  onRetryOccurrences,
  onClose,
}: VocabularyDetailPanelProps) {
  if (selectedEntry === null) {
    return (
      <Card tone="cream" className="p-5">
        <StateNotice
          tone="info"
          title="انتخاب واژه برای مشاهده جزئیات"
          message="روی دکمه «جزئیات» هر واژه کلیک کنید تا آوانگاری، یادداشت، شواهد متنی و آمار فلش‌کارت‌های آن نمایش داده شود."
        />
      </Card>
    );
  }

  return (
    <Card tone="ivory" className="p-5 space-y-4">
      <div className="flex items-start justify-between gap-2 pb-3 border-b border-warm-border">
        <div className="space-y-1">
          <LtrText className="text-xl font-bold text-deep-brown">
            {selectedEntry.lexicalForm.writtenForm}
          </LtrText>
          <p className="text-xs text-ink-secondary">
            فرم نرمال:{' '}
            <LtrText mono>{selectedEntry.lexicalForm.normalizedForm}</LtrText>
            {selectedEntry.lexicalForm.ipa && (
              <>
                <span aria-hidden="true"> · </span>
                <LtrText mono>{selectedEntry.lexicalForm.ipa}</LtrText>
              </>
            )}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>
          بستن
        </Button>
      </div>

      <div className="space-y-2 text-sm">
        <p className="font-bold text-deep-brown">
          معنی فارسی (شماره {toPersianDigits(selectedEntry.item.senseIndex)}):
        </p>
        <p className="text-ink-primary">{selectedEntry.item.persianMeaning}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 text-xs pt-1">
        <div className="rounded-xl bg-surface-low border border-warm-border p-3">
          <p className="text-ink-secondary">نقش دستوری</p>
          <p className="font-semibold text-deep-brown mt-1">
            <LtrText>{selectedEntry.item.partOfSpeech}</LtrText>
          </p>
        </div>
        <div className="rounded-xl bg-surface-low border border-warm-border p-3">
          <p className="text-ink-secondary">سطح و نوع</p>
          <p className="font-semibold text-deep-brown mt-1">
            <LtrText>{selectedEntry.item.cefrLevel}</LtrText>
            <span aria-hidden="true"> · </span>
            <span>{CATEGORY_LABELS_FA[selectedEntry.item.category]}</span>
          </p>
        </div>
      </div>

      {selectedEntry.item.usageNoteFa && (
        <div className="space-y-1 text-xs">
          <p className="font-semibold text-ink-variant">یادداشت کاربردی</p>
          <p className="text-ink-primary leading-relaxed">
            {selectedEntry.item.usageNoteFa}
          </p>
        </div>
      )}

      <div className="space-y-2.5 pt-2 border-t border-warm-border text-xs">
        <p className="font-semibold text-ink-variant tabular-nums">
          شواهد متنی ({toPersianDigits(selectedEntry.occurrences.length)})
        </p>

        {occurrenceLoadErrorFa !== null ? (
          <StateNotice
            tone="error"
            title="خطا در بارگذاری جزئیات شواهد متنی"
            message={occurrenceLoadErrorFa}
            action={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onRetryOccurrences}
              >
                تلاش مجدد
              </Button>
            }
          />
        ) : isLoadingOccurrences ? (
          <p className="text-ink-secondary">در حال بارگذاری جزئیات شواهد...</p>
        ) : occurrenceDetails.length === 0 ? (
          <p className="text-ink-secondary">
            هنوز شاهد متنی برای این معنا ثبت نشده است.
          </p>
        ) : (
          <ul className="space-y-2.5">
            {occurrenceDetails.map((detail) => {
              if (detail.isLegacyUnlinked) {
                return (
                  <li
                    key={detail.occurrence.id}
                    className="rounded-xl bg-surface-low border border-warm-border p-3 space-y-2"
                  >
                    <p className="text-[11px] font-semibold text-ink-secondary">
                      شاهد قدیمی / منبع در دسترس نیست
                    </p>
                    <LtrText
                      as="p"
                      className="text-xs text-deep-brown leading-relaxed"
                    >
                      {detail.occurrence.contextSnippetEn}
                    </LtrText>
                    {detail.occurrence.contextTranslationFa && (
                      <p className="text-xs text-ink-variant">
                        {detail.occurrence.contextTranslationFa}
                      </p>
                    )}
                    <p className="text-[11px] text-ink-secondary">
                      این شاهد مربوط به نسخه پیشین داده است و پیوند مستقیم به
                      رونوشت یا زمان‌بندی برای آن وجود ندارد.
                    </p>
                  </li>
                );
              }

              const hasTiming =
                detail.segment !== null &&
                detail.segment.startMs !== null &&
                detail.segment.endMs !== null;
              const navUrl =
                detail.navigationRef !== null
                  ? buildQueueTranscriptNavigationUrl(
                      detail.navigationRef,
                      detail.occurrence.id,
                    )
                  : null;

              return (
                <li
                  key={detail.occurrence.id}
                  className="rounded-xl bg-surface-low border border-warm-border p-3 space-y-2"
                >
                  {/* Source / Transcript / Segment metadata */}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-secondary tabular-nums">
                    {detail.mediaSource !== null && (
                      <span className="font-semibold text-deep-brown">
                        {detail.mediaSource.title}
                      </span>
                    )}
                    {detail.mediaSource?.archive.isArchived && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-caramel-ink">
                          منبع بایگانی‌شده
                        </span>
                      </>
                    )}
                    {detail.transcript !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          نسخه {toPersianDigits(detail.transcript.versionNumber)}{' '}
                          ({getTranscriptStateLabelFa(detail.transcriptState)})
                        </span>
                      </>
                    )}
                    {detail.segment !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          بخش {toPersianDigits(detail.segment.segmentIndex + 1)}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    {hasTiming ? (
                      <LtrText mono className="text-[11px] text-medium-brown">
                        {formatTranscriptTimestampMs(detail.segment!.startMs)} →{' '}
                        {formatTranscriptTimestampMs(detail.segment!.endMs)}
                      </LtrText>
                    ) : (
                      <span>بدون زمان‌بندی</span>
                    )}
                  </div>

                  {detail.selectedText !== null && (
                    <p className="text-[11px] text-ink-secondary">
                      عبارت انتخاب‌شده:{' '}
                      <LtrText className="font-bold text-deep-brown">
                        {detail.selectedText}
                      </LtrText>
                    </p>
                  )}

                  <LtrText
                    as="p"
                    className="text-xs text-deep-brown leading-relaxed"
                  >
                    {detail.occurrence.contextSnippetEn}
                  </LtrText>

                  {detail.occurrence.contextTranslationFa && (
                    <p className="text-xs text-ink-variant">
                      {detail.occurrence.contextTranslationFa}
                    </p>
                  )}

                  {navUrl !== null && (
                    <div className="pt-1">
                      <Link
                        to={navUrl}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4"
                      >
                        <MaterialIcon
                          name="open_in_new"
                          className="text-[14px]"
                        />
                        <span>مشاهده در رونوشت</span>
                      </Link>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="pt-2 border-t border-warm-border flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary tabular-nums">
        <span>
          فلش‌کارت‌ها: {toPersianDigits(selectedEntry.activeFlashcardCount)}{' '}
          فعال / {toPersianDigits(selectedEntry.flashcardCount)} کل · مرورها:{' '}
          {toPersianDigits(selectedEntry.reviewLogCount)}
        </span>
        <Link
          to={`${APP_ROUTES.FLASHCARDS}?vocabId=${encodeURIComponent(selectedEntry.item.id)}${!selectedEntry.item.archive.isArchived ? '&create=1' : ''}`}
          className="font-semibold text-primary-brown hover:text-deep-brown underline"
        >
          {!selectedEntry.item.archive.isArchived
            ? 'ساخت یا مدیریت فلش‌کارت'
            : 'مدیریت فلش‌کارت‌ها'}
        </Link>
      </div>
    </Card>
  );
}
