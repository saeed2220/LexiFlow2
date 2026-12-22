import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {
  getLearningErrorMessageFa,
  type DeckSummaryDto,
  type FlashcardDetailDto,
  type VocabularyEntryDto,
} from '../../../application';
import {isFlashcardActive, type Workspace} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  LtrText,
  MaterialIcon,
  SegmentedTabs,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  filterFlashcardDetails,
  type ArchiveFilterMode,
} from '../../learning/learningViewHelpers';

const FLASHCARD_FILTER_TABS = [
  {id: 'active' as const, label: 'فعال'},
  {id: 'all' as const, label: 'همه'},
  {id: 'archived' as const, label: 'بایگانی‌شده'},
];

function FlashcardsWorkspace({workspace}: {readonly workspace: Workspace}) {
  const {container} = useAppContainer();
  const [searchParams, setSearchParams] = useSearchParams();
  const deckFilter = searchParams.get('deckId') ?? '';
  const prefillVocabId = searchParams.get('vocabId') ?? '';
  const shouldAutoOpenCreate = searchParams.get('create') === '1';

  const [cards, setCards] = useState<readonly FlashcardDetailDto[]>([]);
  const [decks, setDecks] = useState<readonly DeckSummaryDto[]>([]);
  const [vocabulary, setVocabulary] = useState<readonly VocabularyEntryDto[]>(
    [],
  );

  const [isLoading, setIsLoading] = useState(true);
  const [loadErrorFa, setLoadErrorFa] = useState<string | null>(null);
  const [successMessageFa, setSuccessMessageFa] = useState<string | null>(null);
  const [actionErrorFa, setActionErrorFa] = useState<string | null>(null);

  const [archiveFilter, setArchiveFilter] =
    useState<ArchiveFilterMode>('active');

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedVocabId, setSelectedVocabId] = useState('');
  const [selectedDeckId, setSelectedDeckId] = useState('');
  const [selectedOccurrenceId, setSelectedOccurrenceId] = useState('');
  const [createValidationErrorFa, setCreateValidationErrorFa] = useState<
    string | null
  >(null);
  const [isCreating, setIsCreating] = useState(false);

  const [editingCard, setEditingCard] = useState<FlashcardDetailDto | null>(
    null,
  );
  const [editOccurrenceId, setEditOccurrenceId] = useState('');
  const [isUpdating, setIsUpdating] = useState(false);

  const [archiveCandidate, setArchiveCandidate] =
    useState<FlashcardDetailDto | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    setLoadErrorFa(null);
    try {
      const [cardList, deckList, vocabList] = await Promise.all([
        container.flashcardUseCase.listWorkspaceFlashcards(workspace.id),
        container.deckUseCase.listWorkspaceDecks(workspace.id),
        container.vocabularyUseCase.listWorkspaceVocabulary(workspace.id),
      ]);
      setCards(cardList);
      setDecks(deckList);
      setVocabulary(vocabList);
    } catch (error) {
      setLoadErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsLoading(false);
    }
  }, [
    container.deckUseCase,
    container.flashcardUseCase,
    container.vocabularyUseCase,
    workspace.id,
  ]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      container.flashcardUseCase.listWorkspaceFlashcards(workspace.id),
      container.deckUseCase.listWorkspaceDecks(workspace.id),
      container.vocabularyUseCase.listWorkspaceVocabulary(workspace.id),
    ])
      .then(([cardList, deckList, vocabList]) => {
        if (cancelled) {
          return;
        }
        setCards(cardList);
        setDecks(deckList);
        setVocabulary(vocabList);
        setLoadErrorFa(null);
        setIsLoading(false);

        if (prefillVocabId.length > 0 || shouldAutoOpenCreate) {
          const nextActiveDecks = deckList.filter(
            (d) => !d.deck.archive.isArchived,
          );
          const nextActiveVocabulary = vocabList.filter(
            (v) => !v.item.archive.isArchived,
          );
          const matchedVocab = nextActiveVocabulary.find(
            (entry) => entry.item.id === prefillVocabId,
          );
          if (matchedVocab !== undefined) {
            setSelectedVocabId(matchedVocab.item.id);
            setSelectedOccurrenceId(matchedVocab.occurrences[0]?.id ?? '');
          } else if (nextActiveVocabulary.length > 0) {
            setSelectedVocabId(nextActiveVocabulary[0].item.id);
            setSelectedOccurrenceId('');
          }

          setSelectedDeckId(
            deckFilter && nextActiveDecks.some((d) => d.deck.id === deckFilter)
              ? deckFilter
              : (nextActiveDecks[0]?.deck.id ?? ''),
          );

          if (shouldAutoOpenCreate) {
            setIsCreateOpen(true);
          }

          const nextParams = new URLSearchParams(searchParams);
          nextParams.delete('vocabId');
          nextParams.delete('create');
          setSearchParams(nextParams, {replace: true});
        }
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setLoadErrorFa(getLearningErrorMessageFa(error));
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    container.deckUseCase,
    container.flashcardUseCase,
    container.vocabularyUseCase,
    deckFilter,
    prefillVocabId,
    searchParams,
    setSearchParams,
    shouldAutoOpenCreate,
    workspace.id,
  ]);

  const activeDecks = useMemo(
    () => decks.filter((d) => !d.deck.archive.isArchived),
    [decks],
  );
  const activeVocabulary = useMemo(
    () => vocabulary.filter((v) => !v.item.archive.isArchived),
    [vocabulary],
  );

  const selectedVocabEntry = useMemo(
    () => activeVocabulary.find((v) => v.item.id === selectedVocabId) ?? null,
    [activeVocabulary, selectedVocabId],
  );

  const filteredCards = useMemo(
    () =>
      filterFlashcardDetails(cards, {
        deckId: deckFilter,
        archiveFilter,
      }),
    [cards, deckFilter, archiveFilter],
  );

  const activeCardCount = useMemo(
    () => cards.filter((c) => isFlashcardActive(c.flashcard)).length,
    [cards],
  );
  const archivedCardCount = cards.length - activeCardCount;

  const handleDeckFilterChange = (nextDeckId: string) => {
    if (nextDeckId.trim().length > 0) {
      setSearchParams({deckId: nextDeckId});
    } else {
      setSearchParams({});
    }
  };

  const handleOpenCreate = () => {
    setActionErrorFa(null);
    setCreateValidationErrorFa(null);
    setSelectedVocabId(activeVocabulary[0]?.item.id ?? '');
    setSelectedDeckId(
      deckFilter && activeDecks.some((d) => d.deck.id === deckFilter)
        ? deckFilter
        : (activeDecks[0]?.deck.id ?? ''),
    );
    setSelectedOccurrenceId('');
    setIsCreateOpen(true);
  };

  const handleCreateSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isCreating) {
      return;
    }

    if (selectedVocabId.trim().length === 0) {
      setCreateValidationErrorFa('لطفاً یک واژه فعال انتخاب کنید.');
      return;
    }
    if (selectedDeckId.trim().length === 0) {
      setCreateValidationErrorFa('لطفاً یک دسته فعال انتخاب کنید.');
      return;
    }

    setCreateValidationErrorFa(null);
    setActionErrorFa(null);
    setSuccessMessageFa(null);
    setIsCreating(true);

    try {
      const created = await container.flashcardUseCase.createFlashcard({
        workspaceId: workspace.id,
        deckId: selectedDeckId,
        vocabularyItemId: selectedVocabId,
        primaryOccurrenceId:
          selectedOccurrenceId.trim().length > 0 ? selectedOccurrenceId : null,
      });
      setSuccessMessageFa(
        `فلش‌کارت برای «${created.lexicalForm.writtenForm}» در دسته «${created.deck.title}» ساخته شد.`,
      );
      setIsCreateOpen(false);
      await loadAll();
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsCreating(false);
    }
  };

  const handleOpenEdit = (detail: FlashcardDetailDto) => {
    setEditingCard(detail);
    setEditOccurrenceId(detail.flashcard.primaryOccurrenceId ?? '');
    setActionErrorFa(null);
    setSuccessMessageFa(null);
  };

  const handleEditSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (editingCard === null || isUpdating) {
      return;
    }

    setIsUpdating(true);
    setActionErrorFa(null);
    setSuccessMessageFa(null);

    try {
      await container.flashcardUseCase.updateFlashcard({
        workspaceId: workspace.id,
        flashcardId: editingCard.flashcard.id,
        primaryOccurrenceId:
          editOccurrenceId.trim().length > 0 ? editOccurrenceId : null,
      });
      setSuccessMessageFa(
        `تغییرات فلش‌کارت «${editingCard.lexicalForm.writtenForm}» ذخیره شد.`,
      );
      setEditingCard(null);
      await loadAll();
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsUpdating(false);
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
      await container.flashcardUseCase.archiveFlashcard({
        workspaceId: workspace.id,
        flashcardId: archiveCandidate.flashcard.id,
      });
      setSuccessMessageFa(
        `فلش‌کارت «${archiveCandidate.lexicalForm.writtenForm}» بایگانی شد و سوابق مرور آن حفظ گردید.`,
      );
      setArchiveCandidate(null);
      await loadAll();
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsArchiving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card tone="ivory" className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-deep-brown">فلش‌کارت‌ها</h1>
            <p className="text-xs text-ink-secondary tabular-nums">
              {toPersianDigits(activeCardCount)} کارت فعال
              <span aria-hidden="true"> · </span>
              {toPersianDigits(archivedCardCount)} بایگانی‌شده
              <span aria-hidden="true"> · </span>
              فضای کار: {workspace.name}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {filteredCards.some((c) => isFlashcardActive(c.flashcard)) && (
              <Link
                to={
                  deckFilter
                    ? `${APP_ROUTES.REVIEW}?deckId=${encodeURIComponent(deckFilter)}`
                    : APP_ROUTES.REVIEW
                }
                className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-beige hover:bg-surface-high border border-warm-border text-deep-brown text-sm font-semibold transition-colors"
              >
                <MaterialIcon name="quiz" className="text-[18px]" />
                <span>شروع مرور</span>
              </Link>
            )}

            <Button
              variant="primary"
              size="md"
              onClick={handleOpenCreate}
              disabled={isCreateOpen}
            >
              <MaterialIcon name="add_card" className="text-[18px]" />
              <span>ساخت فلش‌کارت جدید</span>
            </Button>
          </div>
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
          title="خطا در مدیریت فلش‌کارت"
          message={actionErrorFa}
        />
      )}

      {loadErrorFa && (
        <StateNotice
          tone="error"
          title="خطا در بارگذاری فلش‌کارت‌ها"
          message={loadErrorFa}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadAll()}
            >
              تلاش مجدد
            </Button>
          }
        />
      )}

      {archiveCandidate !== null && (
        <Card tone="beige" className="space-y-3 p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <MaterialIcon
              name="archive"
              className="text-[20px] text-caramel-ink mt-0.5"
            />
            <div className="space-y-1 text-xs text-deep-brown leading-relaxed">
              <p className="font-bold">
                آیا از بایگانی کردن فلش‌کارت «
                <LtrText className="font-bold">
                  {archiveCandidate.lexicalForm.writtenForm}
                </LtrText>
                » در دسته «{archiveCandidate.deck.title}» مطمئن هستید؟
              </p>
              <p>
                این کارت دارای{' '}
                {toPersianDigits(archiveCandidate.reviewLogCount)} سابقه مرور
                است. با بایگانی کردن، سابقه مرور و وضعیت زمان‌بندی حفظ می‌شوند و
                در صورت نیاز می‌توانید کارت فعال جدیدی برای این واژه در همین
                دسته بسازید.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              size="sm"
              disabled={isArchiving}
              onClick={() => void handleConfirmArchive()}
            >
              {isArchiving ? 'در حال بایگانی...' : 'تأیید و بایگانی کارت'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={isArchiving}
              onClick={() => setArchiveCandidate(null)}
            >
              انصراف
            </Button>
          </div>
        </Card>
      )}

      {/* Create Flashcard Form */}
      {isCreateOpen && (
        <Card tone="ivory" className="p-5">
          {activeVocabulary.length === 0 || activeDecks.length === 0 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-deep-brown">
                  پیش‌نیاز ساخت فلش‌کارت
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsCreateOpen(false)}
                >
                  بستن
                </Button>
              </div>
              <StateNotice
                tone="warning"
                title="برای ساخت فلش‌کارت به حداقل یک واژه فعال و یک دسته فعال نیاز دارید"
                message="فلش‌کارت‌ها یک واژه موجود در کتابخانه را به یک دسته متصل می‌کنند."
              />
              <div className="flex flex-wrap gap-2.5">
                {activeVocabulary.length === 0 && (
                  <Link
                    to={APP_ROUTES.LIBRARY}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-primary-brown text-ivory text-xs font-semibold"
                  >
                    افزودن واژه در کتابخانه
                  </Link>
                )}
                {activeDecks.length === 0 && (
                  <Link
                    to={APP_ROUTES.DECKS}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-beige border border-warm-border text-deep-brown text-xs font-semibold"
                  >
                    ایجاد دسته جدید
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleCreateSubmit(e)}
              className="space-y-4"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-warm-border">
                <h2 className="text-base font-bold text-deep-brown">
                  ساخت فلش‌کارت از واژه موجود
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isCreating}
                  onClick={() => setIsCreateOpen(false)}
                >
                  بستن
                </Button>
              </div>

              {createValidationErrorFa && (
                <StateNotice tone="error" message={createValidationErrorFa} />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="flashcard-vocab-select"
                    className="text-xs font-semibold text-ink-variant"
                  >
                    انتخاب واژه *
                  </label>
                  <select
                    id="flashcard-vocab-select"
                    value={selectedVocabId}
                    disabled={isCreating}
                    onChange={(e) => {
                      setSelectedVocabId(e.target.value);
                      setSelectedOccurrenceId('');
                    }}
                    className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
                  >
                    {activeVocabulary.map((entry) => (
                      <option key={entry.item.id} value={entry.item.id}>
                        {entry.lexicalForm.writtenForm} —{' '}
                        {entry.item.persianMeaning} (معنا{' '}
                        {toPersianDigits(entry.item.senseIndex)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="flashcard-deck-select"
                    className="text-xs font-semibold text-ink-variant"
                  >
                    انتخاب دسته مقصد *
                  </label>
                  <select
                    id="flashcard-deck-select"
                    value={selectedDeckId}
                    disabled={isCreating}
                    onChange={(e) => setSelectedDeckId(e.target.value)}
                    className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
                  >
                    {activeDecks.map((summary) => (
                      <option key={summary.deck.id} value={summary.deck.id}>
                        {summary.deck.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {selectedVocabEntry &&
                selectedVocabEntry.occurrences.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="flashcard-occ-select"
                      className="text-xs font-semibold text-ink-variant"
                    >
                      شاهد متنی اصلی (اختیاری)
                    </label>
                    <select
                      id="flashcard-occ-select"
                      value={selectedOccurrenceId}
                      disabled={isCreating}
                      onChange={(e) => setSelectedOccurrenceId(e.target.value)}
                      className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
                    >
                      <option value="">بدون شاهد متنی</option>
                      {selectedVocabEntry.occurrences.map((occ) => (
                        <option key={occ.id} value={occ.id}>
                          {occ.contextSnippetEn}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

              <p className="text-[11px] text-ink-secondary">
                برای هر واژه در هر دسته تنها یک فلش‌کارت فعال می‌تواند وجود
                داشته باشد، اما می‌توانید یک واژه را در چند دسته مختلف اضافه
                کنید.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button type="submit" variant="primary" disabled={isCreating}>
                  <MaterialIcon name="save" className="text-[18px]" />
                  <span>
                    {isCreating ? 'در حال ساخت کارت...' : 'ساخت فلش‌کارت'}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isCreating}
                  onClick={() => setIsCreateOpen(false)}
                >
                  انصراف
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {/* Edit Flashcard Panel */}
      {editingCard !== null && (
        <Card tone="ivory" className="p-5">
          <form onSubmit={(e) => void handleEditSubmit(e)} className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-warm-border">
              <h2 className="text-base font-bold text-deep-brown">
                ویرایش فلش‌کارت:{' '}
                <LtrText className="font-bold">
                  {editingCard.lexicalForm.writtenForm}
                </LtrText>
              </h2>
              <Button
                variant="ghost"
                size="sm"
                disabled={isUpdating}
                onClick={() => setEditingCard(null)}
              >
                بستن
              </Button>
            </div>

            <p className="text-xs text-ink-secondary leading-relaxed">
              دسته ({editingCard.deck.title}) و واژه متصل به فلش‌کارت ثابت
              هستند. در صورت وجود شاهد متنی برای این واژه می‌توانید شاهد اصلی
              کارت را تغییر دهید؛ برای ویرایش معنی یا اطلاعات واژه به کتابخانه
              واژگان مراجعه کنید.
            </p>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="flashcard-edit-occ"
                className="text-xs font-semibold text-ink-variant"
              >
                شاهد متنی اصلی
              </label>
              <select
                id="flashcard-edit-occ"
                value={editOccurrenceId}
                disabled={isUpdating}
                onChange={(e) => setEditOccurrenceId(e.target.value)}
                className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
              >
                <option value="">بدون شاهد متنی</option>
                {editingCard.availableOccurrences.map((occ) => (
                  <option key={occ.id} value={occ.id}>
                    {occ.contextSnippetEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <Button type="submit" variant="primary" disabled={isUpdating}>
                {isUpdating ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={isUpdating}
                onClick={() => setEditingCard(null)}
              >
                انصراف
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Filter Bar */}
      <Card tone="cream" className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-7 flex flex-col gap-1.5">
            <label
              htmlFor="flashcard-deck-filter"
              className="text-xs font-semibold text-ink-variant"
            >
              فیلتر بر اساس دسته
            </label>
            <select
              id="flashcard-deck-filter"
              value={deckFilter}
              onChange={(e) => handleDeckFilterChange(e.target.value)}
              className="w-full min-h-[48px] rounded-xl bg-ivory border border-warm-border px-3 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35"
            >
              <option value="">همه دسته‌ها</option>
              {decks.map((summary) => (
                <option key={summary.deck.id} value={summary.deck.id}>
                  {summary.deck.title} (
                  {toPersianDigits(summary.activeFlashcardCount)} فعال)
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-5">
            <SegmentedTabs
              ariaLabel="فیلتر وضعیت فلش‌کارت‌ها"
              options={FLASHCARD_FILTER_TABS}
              value={archiveFilter}
              onChange={setArchiveFilter}
            />
          </div>
        </div>
      </Card>

      {/* Flashcard List */}
      {isLoading ? (
        <Card tone="ivory" className="p-6">
          <StateNotice
            tone="info"
            title="در حال بارگذاری فلش‌کارت‌ها"
            message="در حال دریافت لیست فلش‌کارت‌های فضای کار..."
          />
        </Card>
      ) : cards.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-4">
          <StateNotice
            tone="info"
            title="هنوز فلش‌کارتی ساخته نشده است"
            message="یک واژه را از کتابخانه انتخاب کرده و به یکی از دسته‌ها اضافه کنید."
          />
          <Button variant="primary" size="md" onClick={handleOpenCreate}>
            <MaterialIcon name="add_card" className="text-[18px]" />
            <span>ساخت اولین فلش‌کارت</span>
          </Button>
        </Card>
      ) : filteredCards.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-3">
          <StateNotice
            tone="info"
            title="فلش‌کارتی در این فیلتر یافت نشد"
            message="دسته یا وضعیت انتخاب‌شده را تغییر دهید."
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              handleDeckFilterChange('');
              setArchiveFilter('active');
            }}
          >
            نمایش همه فلش‌کارت‌های فعال
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCards.map((detail) => {
            const active = isFlashcardActive(detail.flashcard);
            return (
              <Card key={detail.flashcard.id} tone="ivory" className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <LtrText className="text-lg font-bold text-deep-brown">
                        {detail.lexicalForm.writtenForm}
                      </LtrText>
                      {detail.lexicalForm.ipa && (
                        <LtrText mono className="text-xs text-ink-secondary">
                          {detail.lexicalForm.ipa}
                        </LtrText>
                      )}
                    </div>
                    <p className="text-sm font-medium text-ink-primary">
                      {detail.vocabularyItem.persianMeaning}
                    </p>
                  </div>

                  <span className="text-xs text-ink-secondary shrink-0">
                    {active ? 'فعال' : 'بایگانی‌شده'}
                  </span>
                </div>

                {detail.primaryOccurrence && (
                  <div className="rounded-xl bg-surface-low border border-warm-border p-3">
                    <LtrText as="p" className="text-xs text-deep-brown">
                      {detail.primaryOccurrence.contextSnippetEn}
                    </LtrText>
                  </div>
                )}

                <p className="text-xs text-ink-secondary tabular-nums">
                  <span>دسته: {detail.deck.title}</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    معنا {toPersianDigits(detail.vocabularyItem.senseIndex)}
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span>مرورها: {toPersianDigits(detail.reviewLogCount)}</span>
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleOpenEdit(detail)}
                  >
                    <MaterialIcon name="edit" className="text-[16px]" />
                    <span>ویرایش</span>
                  </Button>

                  {active && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setArchiveCandidate(detail)}
                    >
                      <MaterialIcon name="archive" className="text-[16px]" />
                      <span>بایگانی</span>
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function FlashcardsPage() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <FlashcardsWorkspace workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
