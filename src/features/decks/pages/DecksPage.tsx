import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {Link} from 'react-router-dom';
import {
  getLearningErrorMessageFa,
  type DeckSummaryDto,
} from '../../../application';
import type {Workspace} from '../../../domain';
import {
  APP_ROUTES,
  Button,
  Card,
  Input,
  MaterialIcon,
  SegmentedTabs,
  StateNotice,
  toPersianDigits,
  useAppContainer,
} from '../../../shared';
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  filterDeckSummaries,
  validateDeckForm,
  type ArchiveFilterMode,
  type DeckFormErrors,
  type DeckFormValues,
} from '../../learning/learningViewHelpers';

const EMPTY_DECK_FORM: DeckFormValues = {
  title: '',
  description: '',
};

const DECK_FILTER_TABS = [
  {id: 'active' as const, label: 'فعال'},
  {id: 'all' as const, label: 'همه'},
  {id: 'archived' as const, label: 'بایگانی‌شده'},
];

function DecksWorkspace({workspace}: {readonly workspace: Workspace}) {
  const {container} = useAppContainer();

  const [decks, setDecks] = useState<readonly DeckSummaryDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadErrorFa, setLoadErrorFa] = useState<string | null>(null);
  const [successMessageFa, setSuccessMessageFa] = useState<string | null>(null);
  const [actionErrorFa, setActionErrorFa] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [archiveFilter, setArchiveFilter] =
    useState<ArchiveFilterMode>('active');

  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingDeck, setEditingDeck] = useState<DeckSummaryDto | null>(null);
  const [formValues, setFormValues] =
    useState<DeckFormValues>(EMPTY_DECK_FORM);
  const [formErrors, setFormErrors] = useState<DeckFormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [archiveCandidate, setArchiveCandidate] =
    useState<DeckSummaryDto | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);

  const loadDecks = useCallback(async () => {
    setIsLoading(true);
    setLoadErrorFa(null);
    try {
      const list = await container.deckUseCase.listWorkspaceDecks(workspace.id);
      setDecks(list);
    } catch (error) {
      setLoadErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsLoading(false);
    }
  }, [container.deckUseCase, workspace.id]);

  useEffect(() => {
    let cancelled = false;
    void container.deckUseCase
      .listWorkspaceDecks(workspace.id)
      .then((list) => {
        if (cancelled) {
          return;
        }
        setDecks(list);
        setLoadErrorFa(null);
        setIsLoading(false);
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
  }, [container.deckUseCase, workspace.id]);

  const filteredDecks = useMemo(
    () =>
      filterDeckSummaries(decks, {
        query: searchQuery,
        archiveFilter,
      }),
    [decks, searchQuery, archiveFilter],
  );

  const activeCount = useMemo(
    () => decks.filter((d) => !d.deck.archive.isArchived).length,
    [decks],
  );
  const archivedCount = decks.length - activeCount;

  const selectedDeck = useMemo(
    () => decks.find((d) => d.deck.id === selectedDeckId) ?? null,
    [decks, selectedDeckId],
  );

  const handleOpenCreateForm = () => {
    setEditingDeck(null);
    setFormValues(EMPTY_DECK_FORM);
    setFormErrors({});
    setActionErrorFa(null);
    setIsFormOpen(true);
  };

  const handleOpenEditForm = (summary: DeckSummaryDto) => {
    setEditingDeck(summary);
    setFormValues({
      title: summary.deck.title,
      description: summary.deck.description,
    });
    setFormErrors({});
    setActionErrorFa(null);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    if (isSubmitting) {
      return;
    }
    setIsFormOpen(false);
    setEditingDeck(null);
    setFormErrors({});
  };

  const handleSubmitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }

    const errors = validateDeckForm(formValues);
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    setActionErrorFa(null);
    setSuccessMessageFa(null);

    try {
      if (editingDeck === null) {
        const created = await container.deckUseCase.createDeck({
          workspaceId: workspace.id,
          title: formValues.title.trim(),
          description: formValues.description.trim(),
        });
        setSuccessMessageFa(`دسته «${created.deck.title}» با موفقیت ساخته شد.`);
        setSelectedDeckId(created.deck.id);
      } else {
        const updated = await container.deckUseCase.updateDeck({
          workspaceId: workspace.id,
          deckId: editingDeck.deck.id,
          title: formValues.title.trim(),
          description: formValues.description.trim(),
        });
        setSuccessMessageFa(`تغییرات دسته «${updated.title}» ذخیره شد.`);
        setSelectedDeckId(updated.id);
      }

      setIsFormOpen(false);
      setEditingDeck(null);
      await loadDecks();
    } catch (error) {
      setActionErrorFa(getLearningErrorMessageFa(error));
    } finally {
      setIsSubmitting(false);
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
      await container.deckUseCase.archiveDeck({
        workspaceId: workspace.id,
        deckId: archiveCandidate.deck.id,
      });
      setSuccessMessageFa(
        `دسته «${archiveCandidate.deck.title}» بایگانی شد. فلش‌کارت‌ها و سوابق مرور مرتبط دست‌نخورده باقی ماندند.`,
      );
      setArchiveCandidate(null);
      await loadDecks();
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
            <h1 className="text-xl font-bold text-deep-brown">مدیریت دسته‌ها</h1>
            <p className="text-xs text-ink-secondary tabular-nums">
              {toPersianDigits(activeCount)} دسته فعال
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
            disabled={isFormOpen && editingDeck === null}
          >
            <MaterialIcon name="create_new_folder" className="text-[18px]" />
            <span>ساخت دسته جدید</span>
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
          title="خطا در مدیریت دسته"
          message={actionErrorFa}
        />
      )}

      {loadErrorFa && (
        <StateNotice
          tone="error"
          title="خطا در بارگذاری دسته‌ها"
          message={loadErrorFa}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadDecks()}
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
                آیا از بایگانی کردن دسته «{archiveCandidate.deck.title}» مطمئن
                هستید؟
              </p>
              <p>
                این دسته دارای{' '}
                {toPersianDigits(archiveCandidate.activeFlashcardCount)}{' '}
                فلش‌کارت فعال و{' '}
                {toPersianDigits(archiveCandidate.reviewLogCount)} سابقه مرور
                است. با بایگانی کردن دسته، هیچ فلش‌کارت، وضعیت زمان‌بندی یا
                سابقه مروری حذف نمی‌شود.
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
              {isArchiving ? 'در حال بایگانی...' : 'تأیید و بایگانی دسته'}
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

      {isFormOpen && (
        <Card tone="ivory" className="p-5">
          <form onSubmit={(e) => void handleSubmitForm(e)} className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-warm-border">
              <h2 className="text-base font-bold text-deep-brown">
                {editingDeck === null ? 'ایجاد دسته جدید' : 'ویرایش دسته'}
              </h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCloseForm}
                disabled={isSubmitting}
              >
                <MaterialIcon name="close" className="text-[18px]" />
                <span>بستن</span>
              </Button>
            </div>

            <Input
              id="deck-title"
              label="عنوان دسته *"
              placeholder="مثال: اصطلاحات پرکاربرد روزمره"
              value={formValues.title}
              disabled={isSubmitting}
              error={formErrors.title}
              onChange={(e) =>
                setFormValues((prev) => ({...prev, title: e.target.value}))
              }
            />

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="deck-description"
                className="text-xs font-semibold text-ink-variant"
              >
                توضیحات دسته (اختیاری)
              </label>
              <textarea
                id="deck-description"
                rows={3}
                maxLength={500}
                disabled={isSubmitting}
                placeholder="موضوع یا هدف آموزشی این دسته..."
                value={formValues.description}
                onChange={(e) =>
                  setFormValues((prev) => ({
                    ...prev,
                    description: e.target.value,
                  }))
                }
                className="w-full rounded-xl bg-ivory border border-warm-border p-3 text-sm text-ink-primary placeholder:text-ink-secondary/65 focus:outline-none focus:ring-2 focus:ring-caramel/35"
              />
              {formErrors.description && (
                <p role="alert" className="text-xs font-medium text-semantic-error">
                  {formErrors.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button type="submit" variant="primary" disabled={isSubmitting}>
                <MaterialIcon name="save" className="text-[18px]" />
                <span>
                  {isSubmitting
                    ? 'در حال ذخیره...'
                    : editingDeck === null
                      ? 'ایجاد دسته'
                      : 'ذخیره تغییرات'}
                </span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={isSubmitting}
                onClick={handleCloseForm}
              >
                انصراف
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card tone="cream" className="p-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-7">
            <Input
              id="deck-search"
              label="جستجو در دسته‌ها"
              placeholder="جستجو بر اساس عنوان یا توضیحات دسته..."
              startIcon={<MaterialIcon name="search" className="text-[18px]" />}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="md:col-span-5">
            <SegmentedTabs
              ariaLabel="فیلتر وضعیت دسته‌ها"
              options={DECK_FILTER_TABS}
              value={archiveFilter}
              onChange={setArchiveFilter}
            />
          </div>
        </div>
      </Card>

      {isLoading ? (
        <Card tone="ivory" className="p-6">
          <StateNotice
            tone="info"
            title="در حال بارگذاری دسته‌ها"
            message="در حال خواندن دسته‌های ذخیره‌شده در حافظه محلی..."
          />
        </Card>
      ) : decks.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-4">
          <StateNotice
            tone="info"
            title="هنوز دسته‌ای ساخته نشده است"
            message="برای دسته‌بندی فلش‌کارت‌ها و شروع مرور، اولین دسته خود را ایجاد کنید."
          />
          <Button variant="primary" size="md" onClick={handleOpenCreateForm}>
            <MaterialIcon name="create_new_folder" className="text-[18px]" />
            <span>ساخت اولین دسته</span>
          </Button>
        </Card>
      ) : filteredDecks.length === 0 ? (
        <Card tone="ivory" className="p-6 space-y-3">
          <StateNotice
            tone="info"
            title="دسته‌ای با این جستجو یا فیلتر یافت نشد"
            message="عبارت جستجو یا فیلتر وضعیت را تغییر دهید."
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setSearchQuery('');
              setArchiveFilter('active');
            }}
          >
            پاک کردن فیلترها
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 flex flex-col gap-3">
            {filteredDecks.map((summary) => {
              const isSelected = selectedDeck?.deck.id === summary.deck.id;
              return (
                <Card
                  key={summary.deck.id}
                  tone={isSelected ? 'beige' : 'ivory'}
                  className="p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <h2 className="text-base font-bold text-deep-brown">
                        {summary.deck.title}
                      </h2>
                      {summary.deck.description && (
                        <p className="text-xs text-ink-variant leading-relaxed">
                          {summary.deck.description}
                        </p>
                      )}
                    </div>
                    <span className="text-xs text-ink-secondary tabular-nums">
                      {summary.deck.archive.isArchived
                        ? 'بایگانی‌شده'
                        : 'فعال'}
                    </span>
                  </div>

                  <p className="text-xs text-ink-secondary tabular-nums">
                    <span>
                      فلش‌کارت فعال: {toPersianDigits(summary.activeFlashcardCount)}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>
                      بایگانی‌شده: {toPersianDigits(summary.archivedFlashcardCount)}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>
                      کل مرورها: {toPersianDigits(summary.reviewLogCount)}
                    </span>
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      variant={isSelected ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() =>
                        setSelectedDeckId(isSelected ? null : summary.deck.id)
                      }
                    >
                      <MaterialIcon name="visibility" className="text-[16px]" />
                      <span>{isSelected ? 'بستن جزئیات' : 'جزئیات'}</span>
                    </Button>

                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenEditForm(summary)}
                    >
                      <MaterialIcon name="edit" className="text-[16px]" />
                      <span>ویرایش</span>
                    </Button>

                    {!summary.deck.archive.isArchived && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setArchiveCandidate(summary)}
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

          <div className="lg:col-span-5">
            {selectedDeck ? (
              <Card tone="ivory" className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-warm-border">
                  <div className="space-y-1">
                    <h2 className="text-lg font-bold text-deep-brown">
                      {selectedDeck.deck.title}
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      وضعیت:{' '}
                      {selectedDeck.deck.archive.isArchived
                        ? 'بایگانی‌شده'
                        : 'فعال'}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedDeckId(null)}
                  >
                    بستن
                  </Button>
                </div>

                <p className="text-xs sm:text-sm text-ink-primary leading-relaxed">
                  {selectedDeck.deck.description ||
                    'توضیحی برای این دسته ثبت نشده است.'}
                </p>

                <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                  <div className="rounded-xl bg-surface-low border border-warm-border p-3">
                    <p className="text-ink-secondary">فلش‌کارت‌های فعال</p>
                    <p className="text-base font-bold text-deep-brown mt-1">
                      {toPersianDigits(selectedDeck.activeFlashcardCount)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-surface-low border border-warm-border p-3">
                    <p className="text-ink-secondary">کل سوابق مرور</p>
                    <p className="text-base font-bold text-deep-brown mt-1">
                      {toPersianDigits(selectedDeck.reviewLogCount)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-warm-border">
                  <Link
                    to={`${APP_ROUTES.FLASHCARDS}?deckId=${encodeURIComponent(selectedDeck.deck.id)}`}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-beige hover:bg-surface-high border border-warm-border text-xs font-semibold text-deep-brown transition-colors"
                  >
                    <MaterialIcon name="style" className="text-[16px]" />
                    <span>مشاهده فلش‌کارت‌ها</span>
                  </Link>

                  {!selectedDeck.deck.archive.isArchived &&
                    selectedDeck.activeFlashcardCount > 0 && (
                      <Link
                        to={`${APP_ROUTES.REVIEW}?deckId=${encodeURIComponent(selectedDeck.deck.id)}`}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-primary-brown hover:bg-deep-brown text-xs font-semibold text-ivory transition-colors"
                      >
                        <MaterialIcon name="quiz" className="text-[16px]" />
                        <span>شروع مرور این دسته</span>
                      </Link>
                    )}
                </div>
              </Card>
            ) : (
              <Card tone="cream" className="p-5">
                <StateNotice
                  tone="info"
                  title="انتخاب دسته برای مشاهده جزئیات"
                  message="روی دکمه «جزئیات» هر دسته کلیک کنید تا آمار کارت‌های فعال، سوابق مرور و دسترسی سریع به تمرین نمایش داده شود."
                />
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function DecksPage() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <DecksWorkspace workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
