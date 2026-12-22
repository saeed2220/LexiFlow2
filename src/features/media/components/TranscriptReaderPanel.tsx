import {useMemo, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import type {
  TranscriptVocabularySummaryDto,
  WorkspaceTranscriptListItemDto,
} from '../../../application';
import type {TranscriptSegment} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  LtrText,
  MaterialIcon,
  StateNotice,
  toPersianDigits,
} from '../../../shared';
import {formatTranscriptTimestampMs} from '../transcriptImportHelpers';
import {
  extractSegmentWordTokens,
  extractSelectionOffsetsFromSegmentElement,
  splitSegmentTextWithHighlights,
  validateTranscriptTextSelection,
  type TranscriptTextSelection,
} from '../transcriptReaderHelpers';

export interface TranscriptReaderPanelProps {
  readonly summary: TranscriptVocabularySummaryDto | null;
  readonly isLoading: boolean;
  readonly errorFa: string | null;
  readonly onRetry: () => void;
  readonly selectedSegmentId: string | null;
  readonly focusedOccurrenceId: string | null;
  readonly activeSiblingTranscript: WorkspaceTranscriptListItemDto | null;
  readonly targetSegmentNoticeFa?: string | null;
  readonly onSelectSegment: (segmentId: string) => void;
  readonly onNavigateToActiveTranscript: (transcriptId: string) => void;
  readonly onRequestCaptureSelection: (
    segment: TranscriptSegment,
    selection: TranscriptTextSelection,
  ) => void;
}

function getTranscriptStateLabelFa(
  state: TranscriptVocabularySummaryDto['transcriptState'],
): string {
  switch (state) {
    case 'active':
      return 'نسخه فعال';
    case 'historical':
      return 'نسخه تاریخی';
    case 'archived':
      return 'بایگانی‌شده';
  }
}

export function TranscriptReaderPanel({
  summary,
  isLoading,
  errorFa,
  onRetry,
  selectedSegmentId,
  focusedOccurrenceId,
  activeSiblingTranscript,
  targetSegmentNoticeFa = null,
  onSelectSegment,
  onNavigateToActiveTranscript,
  onRequestCaptureSelection,
}: TranscriptReaderPanelProps) {
  const segmentTextRefs = useRef<Map<string, HTMLParagraphElement>>(new Map());
  const [activeSelection, setActiveSelection] =
    useState<TranscriptTextSelection | null>(null);
  const [selectionError, setSelectionError] = useState<{
    readonly segmentId: string;
    readonly messageFa: string;
  } | null>(null);
  const [pickerSegmentId, setPickerSegmentId] = useState<string | null>(null);
  const [pickerRange, setPickerRange] = useState<{
    readonly segmentId: string;
    readonly anchorTokenIndex: number;
    readonly focusTokenIndex: number;
  } | null>(null);

  const segmentTokensMap = useMemo(() => {
    const map = new Map<
      string,
      ReturnType<typeof extractSegmentWordTokens>
    >();
    if (summary === null || pickerSegmentId === null) {
      return map;
    }
    const targetSeg = summary.segments.find(
      (entry) => entry.segment.id === pickerSegmentId,
    );
    if (targetSeg !== undefined) {
      map.set(
        targetSeg.segment.id,
        extractSegmentWordTokens(targetSeg.segment.text),
      );
    }
    return map;
  }, [pickerSegmentId, summary]);

  if (isLoading) {
    return (
      <StateNotice
        tone="info"
        title="در حال بارگذاری خوانشگر رونوشت"
        message="در حال خواندن بخش‌های متنی و شواهد واژگان ثبت‌شده در این رونوشت..."
      />
    );
  }

  if (errorFa !== null) {
    return (
      <StateNotice
        tone="error"
        title="خطا در خواندن رونوشت"
        message={errorFa}
        action={
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            تلاش مجدد
          </Button>
        }
      />
    );
  }

  if (summary === null) {
    return null;
  }

  const handleExtractDomSelection = (segment: TranscriptSegment) => {
    if (!summary.canCaptureVocabulary || typeof window === 'undefined') {
      return;
    }
    const containerEl = segmentTextRefs.current.get(segment.id);
    if (containerEl === undefined) {
      return;
    }

    const domSelection = window.getSelection();
    const result = extractSelectionOffsetsFromSegmentElement(
      containerEl,
      segment,
      domSelection,
    );

    if (!result.ok) {
      if (result.reason === 'empty') {
        return;
      }
      setActiveSelection(null);
      setSelectionError({
        segmentId: segment.id,
        messageFa: result.messageFa,
      });
      return;
    }

    setSelectionError(null);
    setActiveSelection(result.selection);
    if (selectedSegmentId !== segment.id) {
      onSelectSegment(segment.id);
    }
  };

  const handleOpenSegmentCapture = (segment: TranscriptSegment) => {
    onSelectSegment(segment.id);
    if (!summary.canCaptureVocabulary) {
      return;
    }

    if (activeSelection !== null && activeSelection.segmentId === segment.id) {
      onRequestCaptureSelection(segment, activeSelection);
      return;
    }

    setSelectionError({
      segmentId: segment.id,
      messageFa:
        'ابتدا یک واژه یا عبارت را درون متن همین بخش با ماوس انتخاب کنید یا از انتخابگر صفحه‌کلید زیر استفاده نمایید.',
    });
    setPickerSegmentId(segment.id);
    setPickerRange(null);
  };

  const handleTokenClick = (segment: TranscriptSegment, tokenIndex: number) => {
    const tokens = segmentTokensMap.get(segment.id) ?? [];
    const clickedToken = tokens[tokenIndex];
    if (clickedToken === undefined) {
      return;
    }

    const nextRange =
      pickerRange !== null && pickerRange.segmentId === segment.id
        ? {
            segmentId: segment.id,
            anchorTokenIndex: pickerRange.anchorTokenIndex,
            focusTokenIndex: tokenIndex,
          }
        : {
            segmentId: segment.id,
            anchorTokenIndex: tokenIndex,
            focusTokenIndex: tokenIndex,
          };

    const startIdx = Math.min(
      nextRange.anchorTokenIndex,
      nextRange.focusTokenIndex,
    );
    const endIdx = Math.max(
      nextRange.anchorTokenIndex,
      nextRange.focusTokenIndex,
    );
    const startToken = tokens[startIdx];
    const endToken = tokens[endIdx];
    if (startToken === undefined || endToken === undefined) {
      return;
    }

    const check = validateTranscriptTextSelection(
      segment,
      startToken.startOffset,
      endToken.endOffset,
    );
    if (!check.ok) {
      setSelectionError({
        segmentId: segment.id,
        messageFa: check.messageFa,
      });
      return;
    }

    setPickerRange(nextRange);
    setSelectionError(null);
    setActiveSelection(check.selection);
    onSelectSegment(segment.id);
  };

  const handleJumpToSegment = (segmentId: string) => {
    onSelectSegment(segmentId);
    if (typeof document !== 'undefined') {
      requestAnimationFrame(() => {
        document
          .getElementById(`transcript-segment-${segmentId}`)
          ?.scrollIntoView({behavior: 'smooth', block: 'center'});
      });
    }
  };

  const archivedReasonFa =
    summary.transcript.archive.isArchived &&
    summary.mediaSource.archive.isArchived
      ? 'این رونوشت و منبع رسانه والد آن هر دو در بایگانی قرار دارند.'
      : summary.transcript.archive.isArchived
        ? 'این نسخه رونوشت در بایگانی قرار دارد.'
        : 'منبع رسانه والد این رونوشت در بایگانی قرار دارد.';

  return (
    <div
      data-testid="transcript-reader-panel"
      className="space-y-4 pt-2"
    >
      {/* Reader Header */}
      <div className="rounded-xl border border-warm-border bg-surface-low p-3.5 sm:p-4 space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-bold text-deep-brown">
                خوانشگر رونوشت — {summary.mediaSource.title}
              </h3>
              <span className="text-xs font-semibold text-primary-brown">
                نسخه {toPersianDigits(summary.transcript.versionNumber)} (
                {getTranscriptStateLabelFa(summary.transcriptState)})
              </span>
            </div>
            <p className="text-xs text-ink-secondary tabular-nums">
              {toPersianDigits(summary.segments.length)} بخش
              <span aria-hidden="true"> · </span>
              {toPersianDigits(summary.totalOccurrenceCount)} شاهد متنی
              <span aria-hidden="true"> · </span>
              {toPersianDigits(summary.uniqueVocabularyCount)} واژه یکتا
              <span aria-hidden="true"> · </span>
              زبان:{' '}
              <LtrText mono className="font-semibold text-deep-brown">
                {summary.transcript.language}
              </LtrText>
              {summary.mediaSource.archive.isArchived && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-semibold text-caramel-ink">
                    منبع بایگانی‌شده
                  </span>
                </>
              )}
            </p>
          </div>
          <LtrText mono className="text-[11px] text-ink-secondary shrink-0">
            {summary.transcript.id}
          </LtrText>
        </div>
      </div>

      {/* Missing deep-linked segment warning */}
      {targetSegmentNoticeFa !== null && (
        <StateNotice
          tone="warning"
          title="بخش درخواستی در این رونوشت یافت نشد"
          message={targetSegmentNoticeFa}
        />
      )}

      {/* Historical Transcript Banner */}
      {summary.isHistoricalTranscriptVersion && (
        <StateNotice
          tone="warning"
          title={`در حال مشاهده نسخه تاریخی (نسخه ${toPersianDigits(summary.transcript.versionNumber)})`}
          message={
            summary.canCaptureVocabulary
              ? 'این نسخه، نسخه فعال کنونی منبع نیست؛ اما چون منبع رسانه فعال است، می‌توانید واژگان جدید را با برچسب نسخه تاریخی از این رونوشت ثبت کنید.'
              : 'این نسخه، نسخه فعال کنونی منبع نیست و به دلیل بایگانی بودن منبع رسانه امکان ثبت واژه جدید از آن وجود ندارد.'
          }
          action={
            activeSiblingTranscript !== null ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  onNavigateToActiveTranscript(
                    activeSiblingTranscript.transcript.id,
                  )
                }
              >
                <MaterialIcon name="arrow_forward" className="text-[16px]" />
                <span>
                  رفتن به نسخه فعال (نسخه{' '}
                  {toPersianDigits(
                    activeSiblingTranscript.transcript.versionNumber,
                  )}
                  )
                </span>
              </Button>
            ) : undefined
          }
        />
      )}

      {/* Archived Transcript/Source Disabled Banner */}
      {!summary.canCaptureVocabulary && (
        <StateNotice
          tone="warning"
          title="ثبت واژه جدید در این رونوشت غیرفعال است"
          message={`${archivedReasonFa} ثبت واژه یا شاهد متنی جدید روی موارد بایگانی‌شده مجاز نیست، اما شواهد واژگانی که پیش‌تر ثبت شده‌اند همچنان قابل خواندن و پیگیری هستند.`}
        />
      )}

      {summary.segments.length === 0 ? (
        <StateNotice
          tone="info"
          title="بخشی برای نمایش وجود ندارد"
          message="این رونوشت هیچ بخش متنی قابل نمایشی ندارد."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Ordered Segments Reader */}
          <div className="xl:col-span-8 flex flex-col gap-3">
            {summary.segments.map(({segment, occurrences}) => {
              const isSelected = selectedSegmentId === segment.id;
              const hasTiming =
                segment.startMs !== null && segment.endMs !== null;
              const slices = splitSegmentTextWithHighlights(
                segment.text,
                occurrences,
                focusedOccurrenceId,
              );
              const isPickerOpen = pickerSegmentId === segment.id;
              const tokens = isPickerOpen
                ? segmentTokensMap.get(segment.id) ?? []
                : [];
              const segmentSelection =
                activeSelection !== null &&
                activeSelection.segmentId === segment.id
                  ? activeSelection
                  : null;
              const segmentErrorFa =
                selectionError !== null &&
                selectionError.segmentId === segment.id
                  ? selectionError.messageFa
                  : null;

              return (
                <article
                  key={segment.id}
                  id={`transcript-segment-${segment.id}`}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => onSelectSegment(segment.id)}
                  className={`rounded-xl border p-3.5 sm:p-4 space-y-2.5 transition-colors ${
                    isSelected
                      ? 'border-caramel bg-beige/45 shadow-sm'
                      : 'border-warm-border bg-surface-low hover:border-warm-border-strong'
                  }`}
                >
                  {/* Segment Header Metadata */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-ink-secondary tabular-nums">
                      <span className="font-bold text-deep-brown">
                        بخش {toPersianDigits(segment.segmentIndex + 1)}
                      </span>
                      {isSelected && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-caramel-ink">
                            بخش انتخاب‌شده
                          </span>
                        </>
                      )}
                      {segment.speaker !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <LtrText className="font-semibold text-primary-brown">
                            {segment.speaker}
                          </LtrText>
                        </>
                      )}
                      {occurrences.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {toPersianDigits(occurrences.length)} شاهد ثبت‌شده
                          </span>
                        </>
                      )}
                    </div>

                    {hasTiming ? (
                      <LtrText mono className="text-[11px] text-medium-brown">
                        {formatTranscriptTimestampMs(segment.startMs)} →{' '}
                        {formatTranscriptTimestampMs(segment.endMs)}
                      </LtrText>
                    ) : (
                      <span className="text-[11px] text-ink-muted">
                        بدون زمان‌بندی
                      </span>
                    )}
                  </div>

                  {/* Exact UTF-16 Preserving Segment Text */}
                  <p
                    ref={(el) => {
                      if (el !== null) {
                        segmentTextRefs.current.set(segment.id, el);
                      } else {
                        segmentTextRefs.current.delete(segment.id);
                      }
                    }}
                    data-segment-text={segment.id}
                    dir="ltr"
                    style={{unicodeBidi: 'isolate'}}
                    onMouseUp={() => handleExtractDomSelection(segment)}
                    onKeyUp={() => handleExtractDomSelection(segment)}
                    onTouchEnd={() => handleExtractDomSelection(segment)}
                    className="font-en block w-full text-start text-sm sm:text-[15px] text-deep-brown leading-7 whitespace-pre-wrap break-words select-text rounded-lg bg-ivory/80 border border-warm-border/70 px-3 py-2.5"
                  >
                    {slices.map((slice) =>
                      slice.isHighlighted ? (
                        <mark
                          key={slice.key}
                          data-occurrence-ids={slice.occurrenceIds.join(',')}
                          className={
                            slice.isFocused
                              ? 'rounded-xs bg-caramel/35 ring-1 ring-caramel px-0.5 text-deep-brown font-semibold'
                              : 'rounded-xs bg-warning-surface px-0.5 text-deep-brown'
                          }
                        >
                          {slice.text}
                        </mark>
                      ) : (
                        slice.text
                      ),
                    )}
                  </p>

                  {/* Selection Error Notice */}
                  {segmentErrorFa !== null && (
                    <StateNotice
                      tone="warning"
                      message={segmentErrorFa}
                    />
                  )}

                  {/* Selected Text Span Action Preview */}
                  {summary.canCaptureVocabulary && segmentSelection !== null && (
                    <div
                      onClick={(event) => event.stopPropagation()}
                      className="rounded-lg border border-caramel/60 bg-ivory p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <span className="text-ink-secondary">
                          عبارت انتخاب‌شده:
                        </span>{' '}
                        <LtrText className="font-bold text-deep-brown">
                          {segmentSelection.selectedText}
                        </LtrText>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() =>
                            onRequestCaptureSelection(segment, segmentSelection)
                          }
                        >
                          <MaterialIcon
                            name="add_circle"
                            className="text-[16px]"
                          />
                          <span>ثبت واژه برای بازه انتخاب‌شده</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setActiveSelection(null);
                            setPickerRange(null);
                          }}
                        >
                          پاک کردن انتخاب
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Segment Capture Controls */}
                  {summary.canCaptureVocabulary && (
                    <div
                      onClick={(event) => event.stopPropagation()}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleOpenSegmentCapture(segment)}
                      >
                        <MaterialIcon
                          name="bookmark_add"
                          className="text-[16px]"
                        />
                        <span>ثبت واژه از این بخش</span>
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          onSelectSegment(segment.id);
                          setSelectionError(null);
                          setPickerSegmentId((prev) =>
                            prev === segment.id ? null : segment.id,
                          );
                          setPickerRange(null);
                        }}
                      >
                        <MaterialIcon name="keyboard" className="text-[16px]" />
                        <span>
                          {isPickerOpen
                            ? 'بستن انتخابگر کلمه'
                            : 'انتخاب با صفحه‌کلید / لمس'}
                        </span>
                      </Button>
                    </div>
                  )}

                  {/* Keyboard / Touch Word-Token Fallback Picker */}
                  {summary.canCaptureVocabulary && isPickerOpen && (
                    <div
                      onClick={(event) => event.stopPropagation()}
                      className="rounded-lg border border-warm-border bg-ivory p-3 space-y-2"
                    >
                      <p className="text-[11px] text-ink-secondary">
                        یک کلمه را برای انتخاب تک‌واژه لمس کنید یا کلمه اول و
                        کلمه آخر را برای انتخاب یک عبارت کلیک نمایید:
                      </p>
                      <div
                        dir="ltr"
                        style={{unicodeBidi: 'isolate'}}
                        className="flex flex-wrap gap-1.5"
                      >
                        {tokens.map((token) => {
                          const isTokenSelected =
                            pickerRange !== null &&
                            pickerRange.segmentId === segment.id &&
                            token.tokenIndex >=
                              Math.min(
                                pickerRange.anchorTokenIndex,
                                pickerRange.focusTokenIndex,
                              ) &&
                            token.tokenIndex <=
                              Math.max(
                                pickerRange.anchorTokenIndex,
                                pickerRange.focusTokenIndex,
                              );
                          return (
                            <button
                              key={`${segment.id}-tok-${token.tokenIndex}`}
                              type="button"
                              onClick={() =>
                                handleTokenClick(segment, token.tokenIndex)
                              }
                              className={`font-en text-xs px-2 py-1 rounded-md border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/40 ${
                                isTokenSelected
                                  ? 'bg-primary-brown text-ivory border-primary-brown'
                                  : 'bg-surface-low text-deep-brown border-warm-border hover:bg-beige'
                              }`}
                            >
                              {token.text}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Segment Captured Occurrences */}
                  {occurrences.length > 0 && (
                    <div className="pt-2 border-t border-warm-border/70 space-y-1.5 text-xs">
                      <p className="font-semibold text-ink-variant">
                        شواهد ثبت‌شده در این بخش (
                        {toPersianDigits(occurrences.length)}):
                      </p>
                      <ul className="space-y-1.5">
                        {occurrences.map((detail) => {
                          const isFocusedOcc =
                            focusedOccurrenceId === detail.occurrence.id;
                          return (
                            <li
                              key={detail.occurrence.id}
                              id={`reader-occurrence-${detail.occurrence.id}`}
                              className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 ${
                                isFocusedOcc
                                  ? 'border-caramel bg-warning-surface'
                                  : 'border-warm-border bg-ivory'
                              }`}
                            >
                              <div className="space-y-0.5 min-w-0">
                                <p className="font-semibold text-deep-brown">
                                  <LtrText>
                                    {detail.selectedText ??
                                      detail.lexicalForm.writtenForm}
                                  </LtrText>
                                  {' — '}
                                  <span>
                                    {detail.vocabularyItem.persianMeaning}
                                  </span>
                                  <span className="ms-2 text-[11px] font-normal text-ink-secondary tabular-nums">
                                    (معنا{' '}
                                    {toPersianDigits(
                                      detail.vocabularyItem.senseIndex,
                                    )}
                                    )
                                  </span>
                                </p>
                                {detail.occurrence.contextTranslationFa !==
                                  null && (
                                  <p className="text-[11px] text-ink-variant">
                                    {detail.occurrence.contextTranslationFa}
                                  </p>
                                )}
                              </div>
                              <Link
                                to={APP_ROUTES.LIBRARY}
                                className="text-[11px] font-semibold text-primary-brown hover:text-deep-brown underline shrink-0"
                              >
                                کتابخانه واژگان
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {/* Transcript Captured Vocabulary Summary Sidebar */}
          <aside className="xl:col-span-4">
            <Card tone="ivory" className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-warm-border">
                <h4 className="text-sm font-bold text-deep-brown">
                  واژگان ثبت‌شده از این رونوشت
                </h4>
                <span className="text-xs text-ink-secondary tabular-nums">
                  {toPersianDigits(summary.vocabularyItems.length)} مورد
                </span>
              </div>

              {summary.vocabularyItems.length === 0 ? (
                <p className="text-xs text-ink-secondary leading-relaxed">
                  هنوز واژه‌ای از بخش‌های این رونوشت ثبت نشده است.
                  {summary.canCaptureVocabulary &&
                    ' برای شروع، یک عبارت انگلیسی را در یکی از بخش‌ها انتخاب کنید.'}
                </p>
              ) : (
                <ul className="divide-y divide-warm-border">
                  {summary.vocabularyItems.map((entry) => (
                    <li
                      key={entry.vocabularyItem.id}
                      className="py-2.5 first:pt-0 last:pb-0 space-y-1 text-xs"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <LtrText className="font-bold text-deep-brown text-sm">
                          {entry.lexicalForm.writtenForm}
                        </LtrText>
                        <span className="text-[11px] text-ink-secondary tabular-nums">
                          {toPersianDigits(entry.occurrenceCount)} شاهد
                          <span aria-hidden="true"> · </span>
                          <LtrText>{entry.vocabularyItem.cefrLevel}</LtrText>
                        </span>
                      </div>
                      <p className="text-ink-primary">
                        {entry.vocabularyItem.persianMeaning}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
                        <span>
                          معنا {toPersianDigits(entry.vocabularyItem.senseIndex)}
                          {entry.vocabularyItem.archive.isArchived &&
                            ' · بایگانی‌شده'}
                        </span>
                        {entry.segmentIds[0] !== undefined && (
                          <button
                            type="button"
                            onClick={() =>
                              handleJumpToSegment(entry.segmentIds[0]!)
                            }
                            className="font-semibold text-primary-brown hover:text-deep-brown underline cursor-pointer"
                          >
                            رفتن به بخش در متن
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
