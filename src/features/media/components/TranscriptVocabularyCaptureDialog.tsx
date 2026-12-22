import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {Link} from 'react-router-dom';
import {
  type AddOccurrenceToVocabularyResultDto,
  type CreateVocabularyWithOccurrenceResultDto,
  type TranscriptVocabularySummaryDto,
  type VocabularyEntryDto,
  type VocabularyOccurrenceDetailDto,
} from '../../../application';
import {
  CEFR_LEVELS,
  prepareLexicalForm,
  VOCABULARY_CATEGORIES,
  type CefrLevel,
  type TranscriptSegment,
  type VocabularyCategory,
} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  Input,
  LtrText,
  MaterialIcon,
  SegmentedTabs,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';
import {
  CATEGORY_LABELS_FA,
  PART_OF_SPEECH_SUGGESTIONS,
} from '../../learning/learningViewHelpers';
import {formatTranscriptTimestampMs} from '../transcriptImportHelpers';
import {
  buildAddOccurrenceToVocabularyInput,
  buildCreateVocabularyWithOccurrenceInput,
  createInitialCaptureVocabularyFormValues,
  getVocabularyCaptureErrorInfo,
  validateCaptureVocabularyForm,
  type CaptureVocabularyFormErrors,
  type CaptureVocabularyFormValues,
  type TranscriptTextSelection,
} from '../transcriptReaderHelpers';

type CaptureMode = 'new-vocabulary' | 'attach-existing';

const CAPTURE_MODE_TABS: ReadonlyArray<{
  readonly id: CaptureMode;
  readonly label: string;
}> = [
  {id: 'new-vocabulary', label: 'ثبت واژه جدید'},
  {id: 'attach-existing', label: 'اتصال به واژه موجود'},
];

interface CaptureCompletionState {
  readonly kind: 'created-with-occurrence' | 'attached-to-existing';
  readonly occurrenceStatus: 'created' | 'reused-existing';
  readonly detail: VocabularyOccurrenceDetailDto;
}

interface SenseConflictState {
  readonly writtenForm: string;
  readonly senseIndex: number;
  readonly suggestedSenseIndex: number | null;
  readonly matchingActiveItemId: string | null;
}

export interface TranscriptVocabularyCaptureDialogProps {
  readonly workspaceId: string;
  readonly summary: TranscriptVocabularySummaryDto;
  readonly segment: TranscriptSegment;
  readonly selection: TranscriptTextSelection;
  readonly onClose: () => void;
  readonly onCaptureSuccess: (detail: VocabularyOccurrenceDetailDto) => void;
}

function tryNormalizeLexical(text: string): string {
  try {
    return prepareLexicalForm(text, 'en').normalizedForm;
  } catch {
    return text.trim().toLowerCase();
  }
}

export function TranscriptVocabularyCaptureDialog({
  workspaceId,
  summary,
  segment,
  selection,
  onClose,
  onCaptureSuccess,
}: TranscriptVocabularyCaptureDialogProps) {
  const {container} = useAppContainer();

  const [mode, setMode] = useState<CaptureMode>('new-vocabulary');
  const [formValues, setFormValues] = useState<CaptureVocabularyFormValues>(() =>
    createInitialCaptureVocabularyFormValues(selection.selectedText),
  );
  const [formErrors, setFormErrors] = useState<CaptureVocabularyFormErrors>({});

  const [senseHint, setSenseHint] = useState<{
    readonly existingCount: number;
    readonly suggestedSenseIndex: number;
  } | null>(null);
  const [senseConflict, setSenseConflict] = useState<SenseConflictState | null>(
    null,
  );

  const [existingEntries, setExistingEntries] = useState<
    readonly VocabularyEntryDto[]
  >([]);
  const [isLoadingExisting, setIsLoadingExisting] = useState(false);
  const [existingLoadErrorFa, setExistingLoadErrorFa] = useState<string | null>(
    null,
  );
  const [attachSearchQuery, setAttachSearchQuery] = useState(() =>
    selection.selectedText.trim(),
  );
  const [selectedExistingVocabId, setSelectedExistingVocabId] = useState<
    string | null
  >(null);
  const [attachContextTranslationFa, setAttachContextTranslationFa] =
    useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitErrorFa, setSubmitErrorFa] = useState<string | null>(null);
  const [completionState, setCompletionState] =
    useState<CaptureCompletionState | null>(null);

  const writtenFormInputRef = useRef<HTMLInputElement | null>(null);
  const attachSearchInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);

  const loadExistingVocabulary = useCallback(async () => {
    setIsLoadingExisting(true);
    setExistingLoadErrorFa(null);
    try {
      const list =
        await container.vocabularyUseCase.listWorkspaceVocabulary(workspaceId);
      setExistingEntries(list);
      return list;
    } catch (error) {
      setExistingLoadErrorFa(getVocabularyCaptureErrorInfo(error).messageFa);
      return null;
    } finally {
      setIsLoadingExisting(false);
    }
  }, [container.vocabularyUseCase, workspaceId]);

  const checkSenseSuggestion = useCallback(
    async (writtenForm: string): Promise<number | null> => {
      const trimmed = writtenForm.trim();
      if (trimmed.length === 0) {
        setSenseHint(null);
        return null;
      }
      try {
        const suggestion =
          await container.vocabularyUseCase.suggestNextSenseIndex(
            workspaceId,
            trimmed,
          );
        if (suggestion.existingSenses.length > 0) {
          setSenseHint({
            existingCount: suggestion.existingSenses.length,
            suggestedSenseIndex: suggestion.suggestedSenseIndex,
          });
        } else {
          setSenseHint(null);
        }
        return suggestion.suggestedSenseIndex;
      } catch {
        setSenseHint(null);
        return null;
      }
    },
    [container.vocabularyUseCase, workspaceId],
  );

  // Focus initial control and inspect existing senses on mount.
  useEffect(() => {
    writtenFormInputRef.current?.focus();
    let cancelled = false;
    void container.vocabularyUseCase
      .suggestNextSenseIndex(workspaceId, selection.selectedText.trim())
      .then((suggestion) => {
        if (cancelled) {
          return;
        }
        if (suggestion.existingSenses.length > 0) {
          setSenseHint({
            existingCount: suggestion.existingSenses.length,
            suggestedSenseIndex: suggestion.suggestedSenseIndex,
          });
        }
      })
      .catch(() => {
        // Non-blocking hint check.
      });

    return () => {
      cancelled = true;
    };
  }, [container.vocabularyUseCase, selection.selectedText, workspaceId]);

  // Escape closes dialog when not submitting.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSubmitting, onClose]);

  // Focus search input when entering attach-existing mode.
  useEffect(() => {
    if (mode === 'attach-existing') {
      attachSearchInputRef.current?.focus();
    }
  }, [mode]);

  const normalizedSelection = useMemo(
    () => tryNormalizeLexical(selection.selectedText),
    [selection.selectedText],
  );

  const {activeMatchingEntries, archivedMatchingCount} = useMemo(() => {
    const q = attachSearchQuery.trim().toLowerCase();
    const active: VocabularyEntryDto[] = [];
    let archivedMatches = 0;

    for (const entry of existingEntries) {
      const matchesQuery =
        q.length === 0 ||
        entry.lexicalForm.writtenForm.toLowerCase().includes(q) ||
        entry.lexicalForm.normalizedForm.includes(q) ||
        entry.item.persianMeaning.toLowerCase().includes(q) ||
        entry.item.partOfSpeech.toLowerCase().includes(q);

      if (!matchesQuery) {
        continue;
      }

      if (entry.item.archive.isArchived) {
        archivedMatches += 1;
      } else {
        active.push(entry);
      }
    }

    active.sort((a, b) => {
      const aExact = a.lexicalForm.normalizedForm === normalizedSelection ? 0 : 1;
      const bExact = b.lexicalForm.normalizedForm === normalizedSelection ? 0 : 1;
      if (aExact !== bExact) {
        return aExact - bExact;
      }
      const formCmp = a.lexicalForm.writtenForm.localeCompare(
        b.lexicalForm.writtenForm,
        'en',
      );
      if (formCmp !== 0) {
        return formCmp;
      }
      return a.item.senseIndex - b.item.senseIndex;
    });

    return {
      activeMatchingEntries: active,
      archivedMatchingCount: archivedMatches,
    };
  }, [attachSearchQuery, existingEntries, normalizedSelection]);

  const handleModeChange = (nextMode: CaptureMode) => {
    if (isSubmitting) {
      return;
    }
    setMode(nextMode);
    setSubmitErrorFa(null);
    setSenseConflict(null);
    if (
      nextMode === 'attach-existing' &&
      existingEntries.length === 0 &&
      !isLoadingExisting
    ) {
      void loadExistingVocabulary();
    }
  };

  const handleSubmitNewVocabulary = async (event: FormEvent) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) {
      return;
    }

    const errors = validateCaptureVocabularyForm(formValues, selection, segment);
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    const dtoResult = buildCreateVocabularyWithOccurrenceInput(
      workspaceId,
      selection,
      formValues,
    );
    if (!dtoResult.ok) {
      setSubmitErrorFa(dtoResult.messageFa);
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setSubmitErrorFa(null);
    setSenseConflict(null);

    try {
      const result: CreateVocabularyWithOccurrenceResultDto =
        await container.vocabularyTranscriptUseCase.createVocabularyWithOccurrence(
          dtoResult.dto,
        );
      setCompletionState({
        kind: 'created-with-occurrence',
        occurrenceStatus: result.occurrenceStatus,
        detail: result.detail,
      });
      onCaptureSuccess(result.detail);
    } catch (error) {
      const info = getVocabularyCaptureErrorInfo(error);
      if (info.code === 'DUPLICATE_VOCABULARY_SENSE') {
        const [suggestedSense, loadedList] = await Promise.all([
          checkSenseSuggestion(formValues.writtenForm),
          existingEntries.length > 0
            ? Promise.resolve(existingEntries)
            : loadExistingVocabulary(),
        ]);

        const targetNormalized = tryNormalizeLexical(formValues.writtenForm);
        const targetSense = Number(formValues.senseIndexText.trim());
        const matchingActive = (loadedList ?? []).find(
          (entry) =>
            !entry.item.archive.isArchived &&
            entry.lexicalForm.normalizedForm === targetNormalized &&
            entry.item.senseIndex === targetSense,
        );

        setSenseConflict({
          writtenForm: formValues.writtenForm.trim(),
          senseIndex: targetSense,
          suggestedSenseIndex: suggestedSense,
          matchingActiveItemId: matchingActive?.item.id ?? null,
        });
      }
      setSubmitErrorFa(info.messageFa);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmitAttachExisting = async (event: FormEvent) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) {
      return;
    }

    if (selectedExistingVocabId === null) {
      setSubmitErrorFa('ابتدا یکی از واژگان فعال را برای اتصال شاهد انتخاب کنید.');
      return;
    }

    if (attachContextTranslationFa.trim().length > 1000) {
      setSubmitErrorFa('ترجمه جمله نباید بیش از ۱۰۰۰ نویسه باشد.');
      return;
    }

    const dtoResult = buildAddOccurrenceToVocabularyInput(
      workspaceId,
      selectedExistingVocabId,
      selection,
      attachContextTranslationFa,
    );
    if (!dtoResult.ok) {
      setSubmitErrorFa(dtoResult.messageFa);
      return;
    }

    submitLockRef.current = true;
    setIsSubmitting(true);
    setSubmitErrorFa(null);

    try {
      const result: AddOccurrenceToVocabularyResultDto =
        await container.vocabularyTranscriptUseCase.addOccurrenceToVocabulary(
          dtoResult.dto,
        );
      setCompletionState({
        kind: 'attached-to-existing',
        occurrenceStatus: result.status,
        detail: result.detail,
      });
      onCaptureSuccess(result.detail);
    } catch (error) {
      setSubmitErrorFa(getVocabularyCaptureErrorInfo(error).messageFa);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleUseSuggestedSenseFromConflict = () => {
    if (senseConflict === null || senseConflict.suggestedSenseIndex === null) {
      return;
    }
    setFormValues((prev) => ({
      ...prev,
      senseIndexText: String(senseConflict.suggestedSenseIndex),
    }));
    setSenseConflict(null);
    setSubmitErrorFa(null);
  };

  const handleSwitchToAttachFromConflict = () => {
    if (senseConflict === null) {
      return;
    }
    setMode('attach-existing');
    setAttachSearchQuery(senseConflict.writtenForm);
    if (senseConflict.matchingActiveItemId !== null) {
      setSelectedExistingVocabId(senseConflict.matchingActiveItemId);
    }
    setSenseConflict(null);
    setSubmitErrorFa(null);
    if (existingEntries.length === 0 && !isLoadingExisting) {
      void loadExistingVocabulary();
    }
  };

  const hasTiming = segment.startMs !== null && segment.endMs !== null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="capture-vocab-dialog-heading"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-deep-brown/40 backdrop-blur-[1px] overflow-y-auto"
    >
      <Card
        tone="ivory"
        className="w-full max-w-2xl max-h-[92vh] overflow-y-auto space-y-4 shadow-xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-warm-border">
          <div className="space-y-1 min-w-0">
            <h2
              id="capture-vocab-dialog-heading"
              className="text-base sm:text-lg font-bold text-deep-brown"
            >
              ثبت واژه و شاهد متنی از رونوشت
            </h2>
            <p className="text-xs text-ink-secondary tabular-nums">
              {summary.mediaSource.title}
              <span aria-hidden="true"> · </span>
              نسخه {toPersianDigits(summary.transcript.versionNumber)}
              <span aria-hidden="true"> · </span>
              بخش {toPersianDigits(segment.segmentIndex + 1)}
              {hasTiming && (
                <>
                  <span aria-hidden="true"> · </span>
                  <LtrText mono className="text-[11px]">
                    {formatTranscriptTimestampMs(segment.startMs)} →{' '}
                    {formatTranscriptTimestampMs(segment.endMs)}
                  </LtrText>
                </>
              )}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={isSubmitting}
            aria-label="بستن پنجره ثبت واژه"
            onClick={onClose}
          >
            <MaterialIcon name="close" className="text-[18px]" />
          </Button>
        </div>

        {/* Historical transcript version warning */}
        {summary.isHistoricalTranscriptVersion && (
          <StateNotice
            tone="warning"
            title="ثبت از نسخه تاریخی رونوشت"
            message={`این رونوشت یک نسخه تاریخی (نسخه ${toPersianDigits(summary.transcript.versionNumber)}) است و نسخه فعال کنونی این منبع رسانه محسوب نمی‌شود؛ اما به دلیل فعال بودن منبع رسانه، ثبت واژه و شاهد از آن مجاز است.`}
          />
        )}

        {/* Selected text & segment context */}
        <div className="rounded-xl border border-warm-border bg-surface-low p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-ink-variant">
              بازه انتخاب‌شده از متن بخش:
            </span>
            <span className="text-[11px] text-ink-secondary tabular-nums">
              موقعیت <LtrText mono>[{selection.startOffset}..{selection.endOffset})</LtrText>
            </span>
          </div>
          <div className="rounded-lg bg-ivory border border-warm-border px-3 py-2">
            <LtrText className="text-sm font-bold text-deep-brown break-words">
              {selection.selectedText}
            </LtrText>
          </div>
          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-ink-secondary">
              متن کامل بخش (Context Snippet):
            </p>
            <LtrText
              as="p"
              className="text-xs text-ink-primary leading-relaxed whitespace-pre-wrap break-words"
            >
              {selection.contextSnippetEn}
            </LtrText>
          </div>
        </div>

        {/* Completion feedback state */}
        {completionState !== null ? (
          <div className="space-y-4">
            {completionState.occurrenceStatus === 'reused-existing' ? (
              <StateNotice
                tone="info"
                title="شاهد متنی تکراری ثبت نشد (استفاده از شاهد موجود)"
                message="این واژه و بازه متنی دقیق در همین بخش پیش‌تر ثبت شده بود؛ بنابراین از تکرار رکورد جلوگیری شد و همان شاهد متنی موجود برگردانده شد."
              />
            ) : (
              <StateNotice
                tone="success"
                title={
                  completionState.kind === 'created-with-occurrence'
                    ? 'واژه و شاهد متنی با موفقیت ثبت شد'
                    : 'شاهد متنی به واژه موجود متصل شد'
                }
                message={
                  completionState.kind === 'created-with-occurrence'
                    ? 'واژه جدید همراه با ارجاع دقیق به این بخش رونوشت در کتابخانه ذخیره شد.'
                    : 'این شاهد متنی جدید به پرونده واژه انتخاب‌شده در کتابخانه اضافه شد.'
                }
              />
            )}

            <div className="rounded-xl border border-warm-border bg-surface-low p-3.5 space-y-1.5 text-xs">
              <p className="font-bold text-deep-brown">
                <LtrText>{completionState.detail.lexicalForm.writtenForm}</LtrText>
                {' — '}
                {completionState.detail.vocabularyItem.persianMeaning}
              </p>
              <p className="text-ink-secondary tabular-nums">
                شماره معنا:{' '}
                {toPersianDigits(
                  completionState.detail.vocabularyItem.senseIndex,
                )}
                <span aria-hidden="true"> · </span>
                <LtrText>{completionState.detail.vocabularyItem.cefrLevel}</LtrText>
                {completionState.detail.selectedText !== null && (
                  <>
                    <span aria-hidden="true"> · </span>
                    عبارت ثبت‌شده:{' '}
                    <LtrText className="font-semibold text-deep-brown">
                      {completionState.detail.selectedText}
                    </LtrText>
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={APP_ROUTES.LIBRARY}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/35"
              >
                <MaterialIcon name="menu_book" className="text-[16px]" />
                <span>مشاهده در کتابخانه واژگان</span>
              </Link>
              <Button variant="secondary" size="md" onClick={onClose}>
                بازگشت به رونوشت
              </Button>
            </div>
          </div>
        ) : (
          <>
            <SegmentedTabs
              ariaLabel="نحوه ثبت واژه برای بازه انتخاب‌شده"
              options={CAPTURE_MODE_TABS}
              value={mode}
              onChange={handleModeChange}
            />

            {submitErrorFa !== null && (
              <StateNotice
                tone="error"
                title="خطا در ثبت واژه"
                message={submitErrorFa}
              />
            )}

            {senseConflict !== null && (
              <div className="rounded-xl border border-caramel bg-warning-surface p-3.5 space-y-2.5 text-xs text-deep-brown">
                <p className="font-bold">
                  معنای شماره {toPersianDigits(senseConflict.senseIndex)} برای «
                  <LtrText className="font-bold">{senseConflict.writtenForm}</LtrText>
                  » از پیش در این فضای کار وجود دارد.
                </p>
                <p className="leading-relaxed text-ink-variant">
                  برای جلوگیری از ثبت معنای تکراری، این درخواست متوقف شد.
                  می‌توانید این شاهد را به واژه موجود متصل کنید یا معنای جدیدی با
                  شماره معنای بالاتر بسازید.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={handleSwitchToAttachFromConflict}
                  >
                    <MaterialIcon name="link" className="text-[16px]" />
                    <span>اتصال شاهد به واژه موجود</span>
                  </Button>
                  {senseConflict.suggestedSenseIndex !== null && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={handleUseSuggestedSenseFromConflict}
                    >
                      <span>
                        ثبت به‌عنوان معنای شماره{' '}
                        {toPersianDigits(senseConflict.suggestedSenseIndex)}
                      </span>
                    </Button>
                  )}
                </div>
              </div>
            )}

            {mode === 'new-vocabulary' ? (
              <form
                onSubmit={(event) => void handleSubmitNewVocabulary(event)}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <Input
                    ref={writtenFormInputRef}
                    id="capture-written-form"
                    label="عبارت انگلیسی *"
                    ltr
                    value={formValues.writtenForm}
                    disabled={isSubmitting}
                    error={formErrors.writtenForm}
                    onBlur={() => void checkSenseSuggestion(formValues.writtenForm)}
                    onChange={(event) =>
                      setFormValues((prev) => ({
                        ...prev,
                        writtenForm: event.target.value,
                      }))
                    }
                  />

                  <Input
                    id="capture-sense-index"
                    label="شماره معنا *"
                    type="number"
                    min={1}
                    step={1}
                    ltr
                    value={formValues.senseIndexText}
                    disabled={isSubmitting}
                    error={formErrors.senseIndexText}
                    onChange={(event) =>
                      setFormValues((prev) => ({
                        ...prev,
                        senseIndexText: event.target.value,
                      }))
                    }
                  />

                  <Input
                    id="capture-ipa"
                    label="آوانگاری IPA (اختیاری)"
                    ltr
                    placeholder="/ˈɛləkwənt/"
                    value={formValues.ipa}
                    disabled={isSubmitting}
                    error={formErrors.ipa}
                    onChange={(event) =>
                      setFormValues((prev) => ({
                        ...prev,
                        ipa: event.target.value,
                      }))
                    }
                  />
                </div>

                <p className="text-[11px] text-ink-secondary">
                  آوانگاری IPA اختیاری است و فقط زمانی که فرم نوشتاری پایه
                  (LexicalForm) برای اولین‌بار ساخته شود ذخیره می‌گردد.
                </p>

                {senseHint !== null && (
                  <StateNotice
                    tone="info"
                    message={`برای این واژه قبلاً ${toPersianDigits(senseHint.existingCount)} معنا ثبت شده است (شماره معنای پیشنهادی جدید: ${toPersianDigits(senseHint.suggestedSenseIndex)}).`}
                    action={
                      formValues.senseIndexText.trim() !==
                      String(senseHint.suggestedSenseIndex) ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() =>
                            setFormValues((prev) => ({
                              ...prev,
                              senseIndexText: String(
                                senseHint.suggestedSenseIndex,
                              ),
                            }))
                          }
                        >
                          استفاده از معنا{' '}
                          {toPersianDigits(senseHint.suggestedSenseIndex)}
                        </Button>
                      ) : undefined
                    }
                  />
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="flex flex-col gap-1.5">
                    <Input
                      id="capture-pos"
                      label="نقش دستوری *"
                      ltr
                      list="capture-pos-suggestions"
                      value={formValues.partOfSpeech}
                      disabled={isSubmitting}
                      error={formErrors.partOfSpeech}
                      onChange={(event) =>
                        setFormValues((prev) => ({
                          ...prev,
                          partOfSpeech: event.target.value,
                        }))
                      }
                    />
                    <datalist id="capture-pos-suggestions">
                      {PART_OF_SPEECH_SUGGESTIONS.map((pos) => (
                        <option key={pos} value={pos} />
                      ))}
                    </datalist>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="capture-category"
                      className="text-xs font-semibold text-ink-variant"
                    >
                      نوع عبارت *
                    </label>
                    <select
                      id="capture-category"
                      value={formValues.category}
                      disabled={isSubmitting}
                      onChange={(event) =>
                        setFormValues((prev) => ({
                          ...prev,
                          category: event.target.value as VocabularyCategory,
                        }))
                      }
                      className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3.5 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
                    >
                      {VOCABULARY_CATEGORIES.map((category) => (
                        <option key={category} value={category}>
                          {CATEGORY_LABELS_FA[category]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="capture-cefr"
                      className="text-xs font-semibold text-ink-variant"
                    >
                      سطح CEFR *
                    </label>
                    <select
                      id="capture-cefr"
                      value={formValues.cefrLevel}
                      disabled={isSubmitting}
                      onChange={(event) =>
                        setFormValues((prev) => ({
                          ...prev,
                          cefrLevel: event.target.value as CefrLevel,
                        }))
                      }
                      className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3.5 text-sm font-en text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
                    >
                      {CEFR_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {level}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <Input
                  id="capture-persian-meaning"
                  label="معنی فارسی *"
                  placeholder="مثال: واضح و رسا"
                  value={formValues.persianMeaning}
                  disabled={isSubmitting}
                  error={formErrors.persianMeaning}
                  onChange={(event) =>
                    setFormValues((prev) => ({
                      ...prev,
                      persianMeaning: event.target.value,
                    }))
                  }
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="capture-usage-note"
                      className="text-xs font-semibold text-ink-variant"
                    >
                      یادداشت کاربردی فارسی (اختیاری)
                    </label>
                    <textarea
                      id="capture-usage-note"
                      rows={2}
                      maxLength={500}
                      disabled={isSubmitting}
                      placeholder="نکته کاربردی یا ترکیب همراه..."
                      value={formValues.usageNoteFa}
                      onChange={(event) =>
                        setFormValues((prev) => ({
                          ...prev,
                          usageNoteFa: event.target.value,
                        }))
                      }
                      className="w-full rounded-xl bg-ivory border border-warm-border p-3 text-xs text-ink-primary placeholder:text-ink-secondary/65 focus:outline-none focus:ring-2 focus:ring-caramel/35"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="capture-context-translation"
                      className="text-xs font-semibold text-ink-variant"
                    >
                      ترجمه فارسی این جمله در رونوشت (اختیاری)
                    </label>
                    <textarea
                      id="capture-context-translation"
                      rows={2}
                      maxLength={1000}
                      disabled={isSubmitting}
                      placeholder="ترجمه فارسی جمله برای درک بهتر کاربرد..."
                      value={formValues.contextTranslationFa}
                      onChange={(event) =>
                        setFormValues((prev) => ({
                          ...prev,
                          contextTranslationFa: event.target.value,
                        }))
                      }
                      className="w-full rounded-xl bg-ivory border border-warm-border p-3 text-xs text-ink-primary placeholder:text-ink-secondary/65 focus:outline-none focus:ring-2 focus:ring-caramel/35"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={isSubmitting}
                  >
                    <MaterialIcon name="save" className="text-[18px]" />
                    <span>
                      {isSubmitting
                        ? 'در حال ثبت واژه و شاهد...'
                        : 'ثبت واژه و شاهد متنی'}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isSubmitting}
                    onClick={onClose}
                  >
                    انصراف
                  </Button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={(event) => void handleSubmitAttachExisting(event)}
                className="space-y-4"
              >
                <Input
                  ref={attachSearchInputRef}
                  id="vocab-attach-search"
                  label="جستجو در واژگان فعال کتابخانه"
                  placeholder="عبارت انگلیسی یا معنی فارسی را وارد کنید..."
                  startIcon={<MaterialIcon name="search" className="text-[18px]" />}
                  value={attachSearchQuery}
                  disabled={isSubmitting}
                  onChange={(event) => setAttachSearchQuery(event.target.value)}
                />

                {archivedMatchingCount > 0 && (
                  <p className="text-[11px] text-ink-secondary">
                    {toPersianDigits(archivedMatchingCount)} واژه هم‌خوان در
                    بایگانی قرار دارند؛ واژگان بایگانی‌شده امکان دریافت شاهد
                    متنی جدید ندارند.
                  </p>
                )}

                {isLoadingExisting ? (
                  <StateNotice
                    tone="info"
                    title="در حال بارگذاری واژگان"
                    message="در حال خواندن واژگان فعال فضای کار..."
                  />
                ) : existingLoadErrorFa !== null ? (
                  <StateNotice
                    tone="error"
                    title="خطا در خواندن فهرست واژگان"
                    message={existingLoadErrorFa}
                    action={
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void loadExistingVocabulary()}
                      >
                        تلاش مجدد
                      </Button>
                    }
                  />
                ) : activeMatchingEntries.length === 0 ? (
                  <StateNotice
                    tone="info"
                    title="واژه فعالی برای اتصال یافت نشد"
                    message="عبارت جستجو را تغییر دهید یا از تب «ثبت واژه جدید» یک واژه تازه بسازید."
                  />
                ) : (
                  <div
                    role="radiogroup"
                    aria-label="انتخاب واژه فعال برای اتصال شاهد"
                    className="max-h-56 overflow-y-auto rounded-xl border border-warm-border bg-surface-low divide-y divide-warm-border"
                  >
                    {activeMatchingEntries.map((entry) => {
                      const isChecked =
                        selectedExistingVocabId === entry.item.id;
                      const isExactForm =
                        entry.lexicalForm.normalizedForm === normalizedSelection;
                      return (
                        <label
                          key={entry.item.id}
                          className={`flex items-start gap-3 p-3 cursor-pointer transition-colors ${
                            isChecked
                              ? 'bg-beige/80'
                              : 'hover:bg-surface-secondary/60'
                          }`}
                        >
                          <input
                            type="radio"
                            name="selected-existing-vocabulary"
                            value={entry.item.id}
                            checked={isChecked}
                            disabled={isSubmitting}
                            onChange={() =>
                              setSelectedExistingVocabId(entry.item.id)
                            }
                            className="mt-1 accent-primary-brown"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5 text-xs">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="font-bold text-deep-brown">
                                <LtrText>{entry.lexicalForm.writtenForm}</LtrText>
                                {isExactForm && (
                                  <span className="ms-2 text-[11px] font-semibold text-success-ink">
                                    (مطابق با عبارت انتخاب‌شده)
                                  </span>
                                )}
                              </span>
                              <span className="text-ink-secondary tabular-nums">
                                معنا {toPersianDigits(entry.item.senseIndex)}
                                <span aria-hidden="true"> · </span>
                                <LtrText>{entry.item.cefrLevel}</LtrText>
                                <span aria-hidden="true"> · </span>
                                <LtrText>{entry.item.partOfSpeech}</LtrText>
                              </span>
                            </div>
                            <p className="text-ink-primary">
                              {entry.item.persianMeaning}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="attach-context-translation"
                    className="text-xs font-semibold text-ink-variant"
                  >
                    ترجمه فارسی این جمله در رونوشت (اختیاری)
                  </label>
                  <textarea
                    id="attach-context-translation"
                    rows={2}
                    maxLength={1000}
                    disabled={isSubmitting}
                    placeholder="ترجمه فارسی جمله برای ذخیره همراه شاهد..."
                    value={attachContextTranslationFa}
                    onChange={(event) =>
                      setAttachContextTranslationFa(event.target.value)
                    }
                    className="w-full rounded-xl bg-ivory border border-warm-border p-3 text-xs text-ink-primary placeholder:text-ink-secondary/65 focus:outline-none focus:ring-2 focus:ring-caramel/35"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={isSubmitting || selectedExistingVocabId === null}
                  >
                    <MaterialIcon name="link" className="text-[18px]" />
                    <span>
                      {isSubmitting
                        ? 'در حال اتصال شاهد...'
                        : 'اتصال شاهد به واژه انتخاب‌شده'}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isSubmitting}
                    onClick={onClose}
                  >
                    انصراف
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
