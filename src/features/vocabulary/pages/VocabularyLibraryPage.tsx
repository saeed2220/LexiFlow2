import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {useSearchParams} from 'react-router-dom';
import {
  getLearningErrorMessageFa,
  type VocabularyArchiveImpactDto,
  type VocabularyEntryDto,
  type VocabularyOccurrenceDetailDto,
} from '../../../application';
import {
  CEFR_LEVELS,
  type CefrLevel,
  type Workspace,
} from '../../../domain';
import {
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
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  CATEGORY_LABELS_FA,
  filterVocabularyEntries,
  groupOccurrencesByVocabularyId,
  validateVocabularyForm,
  VOCABULARY_PAGE_SIZE,
  type ArchiveFilterMode,
  type VocabularyFormErrors,
  type VocabularyFormValues,
} from '../../learning/learningViewHelpers';
import {VocabularyDetailPanel} from '../components/VocabularyDetailPanel';
import {VocabularyFormPanel} from '../components/VocabularyFormPanel';

const EMPTY_FORM: VocabularyFormValues = {
  writtenForm: '',
  senseIndexText: '1',
  partOfSpeech: 'noun',
  persianMeaning: '',
  category: 'word',
  cefrLevel: 'B1',
  usageNoteFa: '',
  ipa: '',
};

const ARCHIVE_FILTER_TABS = [
  {id: 'active' as const, label: 'فعال'},
  {id: 'all' as const, label: 'همه'},
  {id: 'archived' as const, label: 'بایگانی‌شده'},
];

function VocabularyLibraryWorkspace({workspace}: {readonly workspace: Workspace}) {
  const {container} = useAppContainer();
  const [searchParams, setSearchParams] = useSearchParams();
  const searchQuery = searchParams.get('q') ?? '';
  const urlVocabId = searchParams.get('vocabId');

  const [entries, setEntries] = useState<readonly VocabularyEntryDto[]>([]);
  const [occurrenceDetails, setOccurrenceDetails] = useState<
    readonly VocabularyOccurrenceDetailDto[]
  >([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingOccurrences, setIsLoadingOccurrences] = useState(true);
  const [loadErrorFa, setLoadErrorFa] = useState<string | null>(null);
  const [occurrenceLoadErrorFa, setOccurrenceLoadErrorFa] = useState<
    string | null
  >(null);
  const [successMessageFa, setSuccessMessageFa] = useState<string | null>(null);
  const [actionErrorFa, setActionErrorFa] = useState<string | null>(null);

  const [archiveFilter, setArchiveFilter] =
    useState<ArchiveFilterMode>('active');
  const [cefrFilter, setCefrFilter] = useState<CefrLevel | 'ALL'>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedId, setSelectedId] = useState<string | null>(urlVocabId);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VocabularyEntryDto | null>(
    null,
  );
  const [formValues, setFormValues] =
    useState<VocabularyFormValues>(EMPTY_FORM);
  const [formErrors, setFormErrors] = useState<VocabularyFormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [senseHintText, setSenseHintText] = useState<string | null>(null);

  const [archiveCandidate, setArchiveCandidate] =
    useState<VocabularyEntryDto | null>(null);
  const [archiveImpact, setArchiveImpact] =
    useState<VocabularyArchiveImpactDto | null>(null);
  const [isInspectingArchive, setIsInspectingArchive] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);

  const loadWorkspaceData = useCallback(async () => {
    setIsLoading(true);
    setIsLoadingOccurrences(true);
    setLoadErrorFa(null);
    setOccurrenceLoadErrorFa(null);

    const [vocabResult, occurrencesResult] = await Promise.allSettled([
      container.vocabularyUseCase.listWorkspaceVocabulary(workspace.id),
      container.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
        workspaceId: workspace.id,
      }),
    ]);

    if (vocabResult.status === 'fulfilled') {
      setEntries(vocabResult.value);
    } else {
      setLoadErrorFa(getLearningErrorMessageFa(vocabResult.reason));
    }

    if (occurrencesResult.status === 'fulfilled') {
      setOccurrenceDetails(occurrencesResult.value.items);
    } else {
      setOccurrenceDetails([]);
      setOccurrenceLoadErrorFa(
        getLearningErrorMessageFa(occurrencesResult.reason),
      );
    }

    setIsLoading(false);
    setIsLoadingOccurrences(false);
  }, [
    container.vocabularyTranscriptUseCase,
    container.vocabularyUseCase,
    workspace.id,
  ]);

  const reloadOccurrencesOnly = useCallback(async () => {
    setIsLoadingOccurrences(true);
    setOccurrenceLoadErrorFa(null);
    try {
      const page =
        await container.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
          workspaceId: workspace.id,
        });
      setOccurrenceDetails(page.items);
    } catch (error) {
      setOccurrenceDetails([]);
      setOccurrenceLoadErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsLoadingOccurrences(false);
    }
  }, [container.vocabularyTranscriptUseCase, workspace.id]);

  useEffect(() => {
    let cancelled = false;
    void Promise.allSettled([
      container.vocabularyUseCase.listWorkspaceVocabulary(workspace.id),
      container.vocabularyTranscriptUseCase.listOccurrencesByWorkspace({
        workspaceId: workspace.id,
      }),
    ]).then(([vocabResult, occurrencesResult]) => {
      if (cancelled) {
        return;
      }

      if (vocabResult.status === 'fulfilled') {
        setEntries(vocabResult.value);
        setLoadErrorFa(null);
      } else {
        setLoadErrorFa(getLearningErrorMessageFa(vocabResult.reason));
      }

      if (occurrencesResult.status === 'fulfilled') {
        setOccurrenceDetails(occurrencesResult.value.items);
        setOccurrenceLoadErrorFa(null);
      } else {
        setOccurrenceDetails([]);
        setOccurrenceLoadErrorFa(
          getLearningErrorMessageFa(occurrencesResult.reason),
        );
      }

      setIsLoading(false);
      setIsLoadingOccurrences(false);
    });

    return () => {
      cancelled = true;
    };
  }, [
    container.vocabularyTranscriptUseCase,
    container.vocabularyUseCase,
    workspace.id,
  ]);

  const occurrencesByVocabularyId = useMemo(
    () => groupOccurrencesByVocabularyId(occurrenceDetails),
    [occurrenceDetails],
  );

  const filteredEntries = useMemo(
    () =>
      filterVocabularyEntries(entries, {
        query: searchQuery,
        archiveFilter,
        cefrFilter,
      }),
    [entries, searchQuery, archiveFilter, cefrFilter],
  );

  const totalPages = Math.max(
    1,
    Math.ceil(filteredEntries.length / VOCABULARY_PAGE_SIZE),
  );
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIndex = (safePage - 1) * VOCABULARY_PAGE_SIZE;
  const paginatedEntries = useMemo(
    () =>
      filteredEntries.slice(
        pageStartIndex,
        pageStartIndex + VOCABULARY_PAGE_SIZE,
      ),
    [filteredEntries, pageStartIndex],
  );

  const activeCount = useMemo(
    () => entries.filter((e) => !e.item.archive.isArchived).length,
    [entries],
  );
  const archivedCount = entries.length - activeCount;

  const selectedEntry = useMemo(
    () => entries.find((e) => e.item.id === selectedId) ?? null,
    [entries, selectedId],
  );

  const selectedEntryOccurrences = useMemo(
    () =>
      selectedEntry !== null
        ? (occurrencesByVocabularyId.get(selectedEntry.item.id) ?? [])
        : [],
    [occurrencesByVocabularyId, selectedEntry],
  );

  const handleOpenCreateForm = () => {
    setEditingEntry(null);
    setFormValues(EMPTY_FORM);
    setFormErrors({});
    setSenseHintText(null);
    setActionErrorFa(null);
    setIsFormOpen(true);
  };

  const handleOpenEditForm = (entry: VocabularyEntryDto) => {
    setEditingEntry(entry);
    setFormValues({
      writtenForm: entry.lexicalForm.writtenForm,
      senseIndexText: String(entry.item.senseIndex),
      partOfSpeech: entry.item.partOfSpeech,
      persianMeaning: entry.item.persianMeaning,
      category: entry.item.category,
      cefrLevel: entry.item.cefrLevel,
      usageNoteFa: entry.item.usageNoteFa ?? '',
      ipa: entry.lexicalForm.ipa ?? '',
    });
    setFormErrors({});
    setSenseHintText(null);
    setActionErrorFa(null);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    if (isSubmitting) {
      return;
    }
    setIsFormOpen(false);
    setEditingEntry(null);
    setFormErrors({});
    setSenseHintText(null);
  };

  const handleWrittenFormBlur = async () => {
    if (editingEntry !== null) {
      return;
    }
    const trimmed = formValues.writtenForm.trim();
    if (trimmed.length === 0) {
      setSenseHintText(null);
      return;
    }
    try {
      const suggestion =
        await container.vocabularyUseCase.suggestNextSenseIndex(
          workspace.id,
          trimmed,
        );
      if (suggestion.existingSenses.length > 0) {
        setSenseHintText(
          `برای این واژه قبلاً ${toPersianDigits(suggestion.existingSenses.length)} معنا ثبت شده است (شماره معنای پیشنهادی: ${toPersianDigits(suggestion.suggestedSenseIndex)}).`,
        );
        setFormValues((prev) => ({
          ...prev,
          senseIndexText: String(suggestion.suggestedSenseIndex),
        }));
      } else {
        setSenseHintText(null);
      }
    } catch {
      setSenseHintText(null);
    }
  };

  const handleSubmitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const errors = validateVocabularyForm(formValues, editingEntry !== null);
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    setActionErrorFa(null);
    setSuccessMessageFa(null);

    try {
      const senseIndex = Number(formValues.senseIndexText.trim());
      const usageNote =
        formValues.usageNoteFa.trim().length > 0
          ? formValues.usageNoteFa.trim()
          : null;

      if (editingEntry === null) {
        const ipaValue =
          formValues.ipa.trim().length > 0 ? formValues.ipa.trim() : null;
        const created = await container.vocabularyUseCase.createVocabularyItem({
          workspaceId: workspace.id,
          writtenForm: formValues.writtenForm.trim(),
          language: 'en',
          senseIndex,
          partOfSpeech: formValues.partOfSpeech.trim(),
          persianMeaning: formValues.persianMeaning.trim(),
          category: formValues.category,
          cefrLevel: formValues.cefrLevel,
          usageNoteFa: usageNote,
          ipa: ipaValue,
        });
        setSuccessMessageFa(
          `واژه «${created.lexicalForm.writtenForm}» با موفقیت ذخیره شد.`,
        );
        setSelectedId(created.item.id);
      } else {
        const updated = await container.vocabularyUseCase.updateVocabularyItem({
          workspaceId: workspace.id,
          vocabularyItemId: editingEntry.item.id,
          senseIndex,
          partOfSpeech: formValues.partOfSpeech.trim(),
          persianMeaning: formValues.persianMeaning.trim(),
          category: formValues.category,
          cefrLevel: formValues.cefrLevel,
          usageNoteFa: usageNote,
        });
        setSuccessMessageFa(
          `تغییرات واژه «${updated.lexicalForm.writtenForm}» ذخیره شد.`,
        );
        setSelectedId(updated.item.id);
      }

      setIsFormOpen(false);
      setEditingEntry(null);
      setSenseHintText(null);
      await loadWorkspaceData();
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRequestArchive = async (entry: VocabularyEntryDto) => {
    setArchiveCandidate(entry);
    setArchiveImpact(null);
    setIsInspectingArchive(true);
    setActionErrorFa(null);
    try {
      const impact = await container.vocabularyUseCase.inspectArchiveImpact(
        workspace.id,
        entry.item.id,
      );
      setArchiveImpact(impact);
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
      setArchiveCandidate(null);
    } finally {
      setIsInspectingArchive(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (archiveCandidate === null || isArchiving) {
      return;
    }

    setIsArchiving(true);
    setActionErrorFa(null);
    setSuccessMessageFa(null);
    try {
      await container.vocabularyUseCase.archiveVocabularyItem({
        workspaceId: workspace.id,
        vocabularyItemId: archiveCandidate.item.id,
      });
      setSuccessMessageFa(
        `واژه «${archiveCandidate.lexicalForm.writtenForm}» بایگانی شد. فلش‌کارت‌ها و سوابق مرور مرتبط حفظ شدند.`,
      );
      setArchiveCandidate(null);
      setArchiveImpact(null);
      await loadWorkspaceData();
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsArchiving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <Card tone="ivory" className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-deep-brown">
              کتابخانه واژگان
            </h1>
            <p className="text-xs text-ink-secondary tabular-nums">
              {toPersianDigits(activeCount)} واژه فعال
              <span aria-hidden="true"> · </span>
              {toPersianDigits(archivedCount)} بایگانی‌شده
              <span aria-hidden="true"> · </span>
              فضای کار: {workspace.name}
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            onClick={handleOpenCreateForm}
            disabled={isFormOpen && editingEntry === null}
          >
            <MaterialIcon name="add" className="text-[18px]" />
            <span>افزودن واژه جدید</span>
          </Button>
        </div>
      </Card>

      {successMessageFa && (
        <StateNotice
          tone="success"
          title="عملیات موفق"
          message={successMessageFa}
        />
      )}

      {actionErrorFa && (
        <StateNotice
          tone="error"
          title="خطا در عملیات واژه"
          message={actionErrorFa}
        />
      )}

      {loadErrorFa && (
        <StateNotice
          tone="error"
          title="خطا در بارگذاری واژگان"
          message={loadErrorFa}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadWorkspaceData()}
            >
              تلاش مجدد
            </Button>
          }
        />
      )}

      {/* Archive confirmation banner */}
      {archiveCandidate !== null && (
        <Card tone="beige" className="space-y-3 p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <MaterialIcon
              name="archive"
              className="text-[20px] text-caramel-ink mt-0.5"
            />
            <div className="space-y-1 text-xs text-deep-brown leading-relaxed">
              <p className="font-bold">
                آیا از بایگانی کردن واژه «
                <LtrText className="font-bold">
                  {archiveCandidate.lexicalForm.writtenForm}
                </LtrText>
                » (معنای {toPersianDigits(archiveCandidate.item.senseIndex)})
                اطمینان دارید؟
              </p>
              {isInspectingArchive ? (
                <p>در حال بررسی موارد مرتبط...</p>
              ) : (
                archiveImpact && (
                  <p>
                    این واژه دارای{' '}
                    {toPersianDigits(archiveImpact.flashcardCount)} فلش‌کارت (
                    {toPersianDigits(archiveImpact.activeFlashcardCount)} فعال)،{' '}
                    {toPersianDigits(archiveImpact.occurrenceCount)} شاهد متنی و{' '}
                    {toPersianDigits(archiveImpact.reviewLogCount)} سابقه مرور
                    است. با بایگانی کردن، هیچ داده‌ای حذف نمی‌شود و تاریخچه مرور
                    حفظ می‌گردد.
                  </p>
                )
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              disabled={isInspectingArchive || isArchiving}
              onClick={() => void handleConfirmArchive()}
            >
              <span>
                {isArchiving ? 'در حال بایگانی...' : 'تأیید و بایگانی واژه'}
              </span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isArchiving}
              onClick={() => {
                setArchiveCandidate(null);
                setArchiveImpact(null);
              }}
            >
              انصراف
            </Button>
          </div>
        </Card>
      )}

      {/* Create / Edit Vocabulary Form */}
      {isFormOpen && (
        <VocabularyFormPanel
          editingEntry={editingEntry}
          formValues={formValues}
          formErrors={formErrors}
          senseHintText={senseHintText}
          isSubmitting={isSubmitting}
          onChangeValues={setFormValues}
          onWrittenFormBlur={() => void handleWrittenFormBlur()}
          onClose={handleCloseForm}
          onSubmit={(event) => void handleSubmitForm(event)}
        />
      )}

      {/* Filters & Search */}
      <Card tone="cream" className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <Input
              id="vocab-search"
              label="جستجو"
              placeholder="جستجو در عبارت انگلیسی، معنی فارسی یا نقش دستوری..."
              startIcon={<MaterialIcon name="search" className="text-[18px]" />}
              value={searchQuery}
              onChange={(event) => {
                const next = new URLSearchParams(searchParams);
                const val = event.target.value;
                if (val.length > 0) {
                  next.set('q', val);
                } else {
                  next.delete('q');
                }
                setSearchParams(next, {replace: true});
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="md:col-span-4">
            <SegmentedTabs
              ariaLabel="فیلتر وضعیت واژگان"
              options={ARCHIVE_FILTER_TABS}
              value={archiveFilter}
              onChange={(nextFilter) => {
                setArchiveFilter(nextFilter);
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="md:col-span-3 flex flex-col gap-1.5">
            <label
              htmlFor="vocab-filter-cefr"
              className="text-xs font-semibold text-ink-variant"
            >
              فیلتر سطح
            </label>
            <select
              id="vocab-filter-cefr"
              value={cefrFilter}
              onChange={(event) => {
                setCefrFilter(event.target.value as CefrLevel | 'ALL');
                setCurrentPage(1);
              }}
              className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
            >
              <option value="ALL">همه سطوح CEFR</option>
              {CEFR_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      {/* Content states */}
      {isLoading ? (
        <Card tone="ivory" className="p-6">
          <StateNotice
            tone="info"
            title="در حال بارگذاری کتابخانه واژگان"
            message="در حال خواندن واژگان ذخیره‌شده در حافظه محلی..."
          />
        </Card>
      ) : entries.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-4">
          <StateNotice
            tone="info"
            title="هنوز واژه‌ای در این فضای کار ثبت نشده است"
            message="برای شروع یادگیری، اولین واژه یا اصطلاح انگلیسی خود را به کتابخانه اضافه کنید."
          />
          <Button variant="primary" size="md" onClick={handleOpenCreateForm}>
            <MaterialIcon name="add" className="text-[18px]" />
            <span>افزودن اولین واژه</span>
          </Button>
        </Card>
      ) : filteredEntries.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-3">
          <StateNotice
            tone="info"
            title="نتیجه‌ای با فیلترهای فعلی یافت نشد"
            message="عبارت جستجو یا فیلتر وضعیت و سطح CEFR را تغییر دهید."
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setArchiveFilter('active');
              setCefrFilter('ALL');
              setCurrentPage(1);
              if (searchParams.has('q')) {
                const next = new URLSearchParams(searchParams);
                next.delete('q');
                setSearchParams(next, {replace: true});
              }
            }}
          >
            پاک کردن فیلترها
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Vocabulary List + Pagination */}
          <div className="lg:col-span-7 flex flex-col gap-3">
            {paginatedEntries.map((entry) => {
              const isSelected = selectedEntry?.item.id === entry.item.id;
              return (
                <Card
                  key={entry.item.id}
                  tone={isSelected ? 'beige' : 'ivory'}
                  className="p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <LtrText className="text-lg font-bold text-deep-brown">
                          {entry.lexicalForm.writtenForm}
                        </LtrText>
                        {entry.lexicalForm.ipa && (
                          <LtrText
                            mono
                            className="text-xs text-ink-secondary"
                          >
                            {entry.lexicalForm.ipa}
                          </LtrText>
                        )}
                      </div>
                      <p className="text-sm font-medium text-ink-primary">
                        {entry.item.persianMeaning}
                      </p>
                    </div>

                    <div className="text-xs text-ink-secondary tabular-nums">
                      <span>معنا {toPersianDigits(entry.item.senseIndex)}</span>
                      <span aria-hidden="true"> · </span>
                      <LtrText>{entry.item.cefrLevel}</LtrText>
                      {entry.item.archive.isArchived && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-semibold text-caramel-ink">
                            بایگانی‌شده
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-ink-secondary tabular-nums">
                    <span>{CATEGORY_LABELS_FA[entry.item.category]}</span>
                    <span aria-hidden="true"> · </span>
                    <LtrText>{entry.item.partOfSpeech}</LtrText>
                    <span aria-hidden="true"> · </span>
                    <span>
                      {toPersianDigits(entry.activeFlashcardCount)} فلش‌کارت
                      فعال
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>{toPersianDigits(entry.occurrences.length)} شاهد</span>
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant={isSelected ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() =>
                        setSelectedId(isSelected ? null : entry.item.id)
                      }
                    >
                      <MaterialIcon name="visibility" className="text-[16px]" />
                      <span>{isSelected ? 'بستن جزئیات' : 'جزئیات'}</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenEditForm(entry)}
                    >
                      <MaterialIcon name="edit" className="text-[16px]" />
                      <span>ویرایش</span>
                    </Button>

                    {!entry.item.archive.isArchived && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleRequestArchive(entry)}
                      >
                        <MaterialIcon name="archive" className="text-[16px]" />
                        <span>بایگانی</span>
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}

            {filteredEntries.length > VOCABULARY_PAGE_SIZE && (
              <Card
                tone="cream"
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums"
              >
                <span className="text-ink-secondary">
                  نمایش {toPersianDigits(pageStartIndex + 1)} تا{' '}
                  {toPersianDigits(
                    Math.min(
                      pageStartIndex + VOCABULARY_PAGE_SIZE,
                      filteredEntries.length,
                    ),
                  )}{' '}
                  از {toPersianDigits(filteredEntries.length)} واژه
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={safePage <= 1}
                    onClick={() =>
                      setCurrentPage((prev) => Math.max(1, prev - 1))
                    }
                  >
                    صفحه قبل
                  </Button>
                  <span className="font-semibold text-deep-brown px-1">
                    صفحه {toPersianDigits(safePage)} از{' '}
                    {toPersianDigits(totalPages)}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={safePage >= totalPages}
                    onClick={() =>
                      setCurrentPage((prev) => Math.min(totalPages, prev + 1))
                    }
                  >
                    صفحه بعد
                  </Button>
                </div>
              </Card>
            )}
          </div>

          {/* Vocabulary Detail Panel */}
          <div className="lg:col-span-5">
            <VocabularyDetailPanel
              selectedEntry={selectedEntry}
              occurrenceDetails={selectedEntryOccurrences}
              isLoadingOccurrences={isLoadingOccurrences}
              occurrenceLoadErrorFa={occurrenceLoadErrorFa}
              onRetryOccurrences={() => void reloadOccurrencesOnly()}
              onClose={() => setSelectedId(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function VocabularyLibraryPage() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <VocabularyLibraryWorkspace workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
