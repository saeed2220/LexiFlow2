import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {Link, useSearchParams} from 'react-router-dom';
import {
  type MediaSourceArchiveImpactDto,
  type TranscriptArchiveImpactDto,
  type TranscriptLifecycleState,
  type TranscriptVocabularySummaryDto,
  type WorkspaceTranscriptListItemDto,
} from '../../../application';
import type {MediaSource, TranscriptSegment, Workspace} from '../../../domain';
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
import {WorkspaceSessionGate} from '../../learning/WorkspaceSessionGate';
import {
  buildAddVersionImportUrl,
  buildMediaSourceQueueGroups,
  executeActivateTranscriptAction,
  executeArchiveMediaSourceAction,
  executeArchiveTranscriptAction,
  executeInspectMediaSourceArchiveImpact,
  executeInspectTranscriptArchiveImpact,
  executeRestoreMediaSourceAction,
  executeUpdateMediaSourceTitleAction,
  formatIsoDateFa,
  getMediaKindLabelFa,
  getMediaLifecycleErrorMessageFa,
  getTranscriptFormatLabelFa,
  loadWorkspacePersistedTranscripts,
  runWithSubmissionLock,
  validateMediaSourceTitleDraft,
  type MediaSourceArchiveFilter,
  type MediaSourceKindFilter,
  type MediaSourceQueueGroup,
  type QueueArchiveFilter,
  type QueueSortOrder,
} from '../transcriptImportHelpers';
import {
  getVocabularyCaptureErrorInfo,
  loadTranscriptReaderSummary,
  parseQueueTranscriptNavigationParams,
  type TranscriptTextSelection,
} from '../transcriptReaderHelpers';
import {TranscriptReaderPanel} from './TranscriptReaderPanel';
import {TranscriptVocabularyCaptureDialog} from './TranscriptVocabularyCaptureDialog';

const QUEUE_FILTER_TABS: ReadonlyArray<{
  readonly id: QueueArchiveFilter;
  readonly label: string;
}> = [
  {id: 'all', label: 'همه'},
  {id: 'active', label: 'نسخه‌های فعال'},
  {id: 'historical', label: 'نسخه‌های تاریخی'},
  {id: 'archived', label: 'بایگانی‌شده'},
];

function getTranscriptStatusBadge(state: TranscriptLifecycleState): {
  readonly labelFa: string;
  readonly icon: string;
  readonly className: string;
} {
  switch (state) {
    case 'active':
      return {
        labelFa: 'نسخه فعال',
        icon: 'check_circle',
        className:
          'bg-success-surface border-semantic-success/35 text-success-ink',
      };
    case 'historical':
      return {
        labelFa: 'نسخه تاریخی',
        icon: 'history',
        className: 'bg-warning-surface border-caramel/40 text-caramel-ink',
      };
    case 'archived':
      return {
        labelFa: 'بایگانی‌شده',
        icon: 'archive',
        className: 'bg-surface-secondary border-warm-border text-ink-secondary',
      };
  }
}

function getSourceStatusBadge(isArchived: boolean): {
  readonly labelFa: string;
  readonly icon: string;
  readonly className: string;
} {
  if (isArchived) {
    return {
      labelFa: 'منبع بایگانی‌شده',
      icon: 'inventory_2',
      className: 'bg-surface-secondary border-warm-border-strong text-ink-variant',
    };
  }
  return {
    labelFa: 'منبع فعال',
    icon: 'folder_open',
    className: 'bg-success-surface/80 border-semantic-success/30 text-success-ink',
  };
}

function getMediaKindIcon(kind: MediaSource['kind']): string {
  switch (kind) {
    case 'online-url':
      return 'link';
    case 'local-media':
      return 'audio_file';
    case 'pasted-transcript':
      return 'notes';
  }
}

function getFilterEmptyNotice(filter: QueueArchiveFilter): {
  readonly title: string;
  readonly message: string;
} {
  switch (filter) {
    case 'active':
      return {
        title: 'هیچ نسخه فعالی در این نما وجود ندارد',
        message:
          'در حال حاضر نسخه فعال منطبق با فیلترها یافت نشد. می‌توانید از تب «نسخه‌های تاریخی» یک نسخه را فعال کنید یا تب «همه» را ببینید.',
      };
    case 'historical':
      return {
        title: 'هیچ نسخه تاریخی‌ای یافت نشد',
        message:
          'هنگامی که برای یک منبع رسانه بیش از یک نسخه رونوشت ثبت شود، نسخه‌های غیرفعال قبلی در این بخش نمایش داده می‌شوند.',
      };
    case 'archived':
      return {
        title: 'هیچ رونوشت بایگانی‌شده‌ای وجود ندارد',
        message:
          'در این فضای کار هنوز هیچ رونوشتی بایگانی نشده است. با بایگانی کردن، داده‌ها و تاریخچه واژگان همچنان محفوظ می‌مانند.',
      };
    case 'all':
      return {
        title: 'موردی با فیلترهای فعلی یافت نشد',
        message:
          'هیچ منبع یا رونوشتی با جستجو و فیلترهای انتخاب‌شده مطابقت ندارد.',
      };
  }
}

interface ArchiveTranscriptDialogState {
  readonly item: WorkspaceTranscriptListItemDto;
  readonly isInspecting: boolean;
  readonly impact: TranscriptArchiveImpactDto | null;
  readonly inspectErrorFa: string | null;
}

interface ArchiveSourceDialogState {
  readonly group: MediaSourceQueueGroup;
  readonly isInspecting: boolean;
  readonly impact: MediaSourceArchiveImpactDto | null;
  readonly inspectErrorFa: string | null;
}

interface EditTitleDialogState {
  readonly mediaSource: MediaSource;
  readonly draftTitle: string;
  readonly validationErrorFa: string | null;
}

function TranscriptQueueWorkspaceContent({
  workspace,
}: {
  readonly workspace: Workspace;
}) {
  const {container} = useAppContainer();
  const [searchParams] = useSearchParams();

  const [items, setItems] = useState<
    readonly WorkspaceTranscriptListItemDto[]
  >([]);
  const [filterMode, setFilterMode] = useState<QueueArchiveFilter>('all');
  const [mediaKindFilter, setMediaKindFilter] =
    useState<MediaSourceKindFilter>('all');
  const [mediaArchiveFilter, setMediaArchiveFilter] =
    useState<MediaSourceArchiveFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<QueueSortOrder>('newest-first');

  const [isLoading, setIsLoading] = useState(true);
  const [loadErrorFa, setLoadErrorFa] = useState<string | null>(null);

  const [collapsedSourceIds, setCollapsedSourceIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [highlightedTranscriptId, setHighlightedTranscriptId] = useState<
    string | null
  >(null);

  const [inspectedTranscriptId, setInspectedTranscriptId] = useState<
    string | null
  >(null);
  const [inspectedSummary, setInspectedSummary] =
    useState<TranscriptVocabularySummaryDto | null>(null);
  const [isLoadingSummary, setIsLoadingSummary] = useState(false);
  const [summaryErrorFa, setSummaryErrorFa] = useState<string | null>(null);
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(
    null,
  );
  const [focusedOccurrenceId, setFocusedOccurrenceId] = useState<string | null>(
    null,
  );
  const [targetSegmentNoticeFa, setTargetSegmentNoticeFa] = useState<
    string | null
  >(null);

  const [captureDialogState, setCaptureDialogState] = useState<{
    readonly summary: TranscriptVocabularySummaryDto;
    readonly segment: TranscriptSegment;
    readonly selection: TranscriptTextSelection;
  } | null>(null);

  const [pendingActionKey, setPendingActionKey] = useState<string | null>(null);
  const [actionSuccessFa, setActionSuccessFa] = useState<string | null>(null);
  const [actionErrorFa, setActionErrorFa] = useState<string | null>(null);
  const [refreshWarningFa, setRefreshWarningFa] = useState<string | null>(null);

  const [archiveTranscriptDialog, setArchiveTranscriptDialog] =
    useState<ArchiveTranscriptDialogState | null>(null);
  const [archiveSourceDialog, setArchiveSourceDialog] =
    useState<ArchiveSourceDialogState | null>(null);
  const [editTitleDialog, setEditTitleDialog] =
    useState<EditTitleDialogState | null>(null);

  const mutationLockRef = useRef(false);
  const appliedNavKeyRef = useRef<string | null>(null);
  const isMutating = pendingActionKey !== null;

  const openTranscriptReader = useCallback(
    async (
      transcriptId: string,
      options?: {
        readonly targetSegmentId?: string | null;
        readonly targetOccurrenceId?: string | null;
      },
    ) => {
      setInspectedTranscriptId(transcriptId);
      setInspectedSummary(null);
      setSummaryErrorFa(null);
      setTargetSegmentNoticeFa(null);
      setSelectedSegmentId(options?.targetSegmentId ?? null);
      setFocusedOccurrenceId(options?.targetOccurrenceId ?? null);
      setIsLoadingSummary(true);

      try {
        const summary = await loadTranscriptReaderSummary(
          container,
          workspace.id,
          transcriptId,
        );
        setInspectedSummary(summary);
        setCaptureDialogState((current) =>
          current !== null && current.summary.transcript.id === summary.transcript.id
            ? {...current, summary}
            : current,
        );

        const requestedSegId = options?.targetSegmentId ?? null;
        if (requestedSegId !== null) {
          const existsInSummary = summary.segments.some(
            (entry) => entry.segment.id === requestedSegId,
          );
          if (!existsInSummary) {
            setTargetSegmentNoticeFa(
              'بخش متنی مشخص‌شده در پیوند در این رونوشت یافت نشد.',
            );
            setSelectedSegmentId(summary.segments[0]?.segment.id ?? null);
          } else {
            setSelectedSegmentId(requestedSegId);
            if (typeof document !== 'undefined') {
              requestAnimationFrame(() => {
                document
                  .getElementById(`transcript-segment-${requestedSegId}`)
                  ?.scrollIntoView({behavior: 'smooth', block: 'center'});
              });
            }
          }
        } else {
          setSelectedSegmentId(summary.segments[0]?.segment.id ?? null);
        }
      } catch (error) {
        setSummaryErrorFa(getVocabularyCaptureErrorInfo(error).messageFa);
      } finally {
        setIsLoadingSummary(false);
      }
    },
    [container, workspace.id],
  );

  const refreshQueueAfterMutation = useCallback(
    async (successMessageFa: string) => {
      setActionSuccessFa(successMessageFa);
      setActionErrorFa(null);
      setRefreshWarningFa(null);
      try {
        const refreshed = await loadWorkspacePersistedTranscripts(
          container,
          workspace.id,
        );
        setItems(refreshed);
        setLoadErrorFa(null);

        if (inspectedTranscriptId !== null) {
          try {
            const refreshedSummary = await loadTranscriptReaderSummary(
              container,
              workspace.id,
              inspectedTranscriptId,
            );
            setInspectedSummary(refreshedSummary);
          } catch {
            // Non-blocking refresh of currently open reader.
          }
        }
      } catch (refreshError) {
        setRefreshWarningFa(
          `عملیات انجام شد، اما بارگذاری مجدد فهرست با خطا مواجه شد: ${getMediaLifecycleErrorMessageFa(refreshError)} لطفاً دکمه «به‌روزرسانی» را بزنید.`,
        );
      }
    },
    [container, inspectedTranscriptId, workspace.id],
  );

  const loadTranscripts = useCallback(async () => {
    setIsLoading(true);
    setLoadErrorFa(null);
    setRefreshWarningFa(null);
    try {
      const loaded = await loadWorkspacePersistedTranscripts(
        container,
        workspace.id,
      );
      setItems(loaded);
    } catch (error) {
      setLoadErrorFa(getMediaLifecycleErrorMessageFa(error));
    } finally {
      setIsLoading(false);
    }
  }, [container, workspace.id]);

  useEffect(() => {
    let cancelled = false;
    void loadWorkspacePersistedTranscripts(container, workspace.id)
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setItems(loaded);
        setLoadErrorFa(null);
        setIsLoading(false);
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setLoadErrorFa(getMediaLifecycleErrorMessageFa(error));
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [container, workspace.id]);

  useEffect(() => {
    if (
      archiveTranscriptDialog === null &&
      archiveSourceDialog === null &&
      editTitleDialog === null
    ) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isMutating) {
        return;
      }
      setArchiveTranscriptDialog(null);
      setArchiveSourceDialog(null);
      setEditTitleDialog(null);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    archiveTranscriptDialog,
    archiveSourceDialog,
    editTitleDialog,
    isMutating,
  ]);

  const allItemsById = useMemo(() => {
    const map = new Map<string, WorkspaceTranscriptListItemDto>();
    for (const item of items) {
      map.set(item.transcript.id, item);
    }
    return map;
  }, [items]);

  const workspaceCounts = useMemo(() => {
    let active = 0;
    let historical = 0;
    let archived = 0;
    const sourceIds = new Set<string>();
    for (const item of items) {
      sourceIds.add(item.mediaSource.id);
      if (item.transcriptState === 'active') {
        active += 1;
      } else if (item.transcriptState === 'historical') {
        historical += 1;
      } else {
        archived += 1;
      }
    }
    return {
      total: items.length,
      sources: sourceIds.size,
      active,
      historical,
      archived,
    };
  }, [items]);

  const groupedSources = useMemo(
    () =>
      buildMediaSourceQueueGroups(items, {
        transcriptFilter: filterMode,
        mediaKindFilter,
        mediaArchiveFilter,
        searchQuery,
        sortOrder,
      }),
    [items, filterMode, mediaKindFilter, mediaArchiveFilter, searchQuery, sortOrder],
  );

  const selectedItem = useMemo(
    () =>
      items.find((item) => item.transcript.id === inspectedTranscriptId) ?? null,
    [items, inspectedTranscriptId],
  );

  const activeSiblingForSelected = useMemo(() => {
    if (selectedItem === null || selectedItem.transcriptState !== 'historical') {
      return null;
    }
    return (
      items.find(
        (candidate) =>
          candidate.mediaSource.id === selectedItem.mediaSource.id &&
          candidate.transcript.language === selectedItem.transcript.language &&
          candidate.transcriptState === 'active',
      ) ?? null
    );
  }, [items, selectedItem]);

  const parsedNavParams = useMemo(
    () => parseQueueTranscriptNavigationParams(searchParams),
    [searchParams],
  );

  const deepLinkNoticeFa = useMemo(() => {
    if (isLoading || loadErrorFa !== null) {
      return null;
    }
    if (
      parsedNavParams.transcriptId !== null &&
      !allItemsById.has(parsedNavParams.transcriptId)
    ) {
      return 'رونوشت مشخص‌شده در پیوند در این فضای کار یافت نشد یا در دسترس نیست.';
    }
    return null;
  }, [allItemsById, isLoading, loadErrorFa, parsedNavParams.transcriptId]);

  useEffect(() => {
    if (isLoading || loadErrorFa !== null) {
      return;
    }

    if (parsedNavParams.transcriptId === null) {
      appliedNavKeyRef.current = null;
      return;
    }

    const navKey = `${workspace.id}:${searchParams.toString()}`;
    if (appliedNavKeyRef.current === navKey) {
      return;
    }

    const targetItem = allItemsById.get(parsedNavParams.transcriptId);
    if (targetItem === undefined) {
      return;
    }
    appliedNavKeyRef.current = navKey;

    let cancelled = false;
    void loadTranscriptReaderSummary(
      container,
      workspace.id,
      targetItem.transcript.id,
    )
      .then((summary) => {
        if (cancelled) {
          return;
        }
        setFilterMode('all');
        setMediaKindFilter('all');
        setMediaArchiveFilter('all');
        setSearchQuery('');
        setCollapsedSourceIds((prev) => {
          const next = new Set(prev);
          next.delete(targetItem.mediaSource.id);
          return next;
        });
        setHighlightedTranscriptId(targetItem.transcript.id);
        setInspectedTranscriptId(targetItem.transcript.id);
        setInspectedSummary(summary);
        setSummaryErrorFa(null);
        setIsLoadingSummary(false);
        setFocusedOccurrenceId(parsedNavParams.occurrenceId);

        const requestedSegId = parsedNavParams.segmentId;
        if (requestedSegId !== null) {
          const existsInSummary = summary.segments.some(
            (entry) => entry.segment.id === requestedSegId,
          );
          if (!existsInSummary) {
            setTargetSegmentNoticeFa(
              'بخش متنی مشخص‌شده در پیوند در این رونوشت یافت نشد.',
            );
            setSelectedSegmentId(summary.segments[0]?.segment.id ?? null);
          } else {
            setTargetSegmentNoticeFa(null);
            setSelectedSegmentId(requestedSegId);
            if (typeof document !== 'undefined') {
              requestAnimationFrame(() => {
                document
                  .getElementById(`transcript-segment-${requestedSegId}`)
                  ?.scrollIntoView({behavior: 'smooth', block: 'center'});
              });
            }
          }
        } else {
          setTargetSegmentNoticeFa(null);
          setSelectedSegmentId(summary.segments[0]?.segment.id ?? null);
        }
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setInspectedTranscriptId(targetItem.transcript.id);
        setInspectedSummary(null);
        setIsLoadingSummary(false);
        setSummaryErrorFa(getVocabularyCaptureErrorInfo(error).messageFa);
      });

    return () => {
      cancelled = true;
    };
  }, [
    allItemsById,
    container,
    isLoading,
    loadErrorFa,
    parsedNavParams,
    searchParams,
    workspace.id,
  ]);

  const hasSecondaryFilters =
    mediaKindFilter !== 'all' ||
    mediaArchiveFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const toggleSourceGroup = (mediaSourceId: string) => {
    setCollapsedSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(mediaSourceId)) {
        next.delete(mediaSourceId);
      } else {
        next.add(mediaSourceId);
      }
      return next;
    });
  };

  const handleExpandAllGroups = () => {
    setCollapsedSourceIds(new Set());
  };

  const handleCollapseAllGroups = () => {
    setCollapsedSourceIds(
      new Set(groupedSources.map((group) => group.mediaSource.id)),
    );
  };

  const handleResetFilters = () => {
    setFilterMode('all');
    setMediaKindFilter('all');
    setMediaArchiveFilter('all');
    setSearchQuery('');
  };

  const handleNavigateToTranscriptRow = (targetTranscriptId: string) => {
    const targetItem = allItemsById.get(targetTranscriptId);
    if (targetItem === undefined) {
      return;
    }

    const visibleInCurrentFilters = groupedSources.some((group) =>
      group.items.some((item) => item.transcript.id === targetTranscriptId),
    );
    if (!visibleInCurrentFilters) {
      setFilterMode('all');
      setMediaKindFilter('all');
      setMediaArchiveFilter('all');
      setSearchQuery('');
    }

    setCollapsedSourceIds((prev) => {
      const next = new Set(prev);
      next.delete(targetItem.mediaSource.id);
      return next;
    });
    setHighlightedTranscriptId(targetTranscriptId);

    if (typeof document !== 'undefined') {
      requestAnimationFrame(() => {
        const element = document.getElementById(
          `transcript-row-${targetTranscriptId}`,
        );
        element?.scrollIntoView({behavior: 'smooth', block: 'center'});
      });
    }
  };

  const handleNavigateToParent = (parentTranscriptId: string) => {
    handleNavigateToTranscriptRow(parentTranscriptId);
  };

  const handleNavigateToActiveSibling = (activeTranscriptId: string) => {
    handleNavigateToTranscriptRow(activeTranscriptId);
    void openTranscriptReader(activeTranscriptId);
  };

  const handleInspectSegments = async (transcriptId: string) => {
    if (inspectedTranscriptId === transcriptId && !isLoadingSummary) {
      setInspectedTranscriptId(null);
      setInspectedSummary(null);
      setSummaryErrorFa(null);
      setSelectedSegmentId(null);
      setFocusedOccurrenceId(null);
      setTargetSegmentNoticeFa(null);
      return;
    }

    await openTranscriptReader(transcriptId);
  };

  const handleActivateTranscript = async (
    item: WorkspaceTranscriptListItemDto,
  ) => {
    if (isMutating) {
      return;
    }

    await runWithSubmissionLock(mutationLockRef, async () => {
      setPendingActionKey(`activate:${item.transcript.id}`);
      setActionSuccessFa(null);
      setActionErrorFa(null);
      setRefreshWarningFa(null);

      try {
        const outcome = await executeActivateTranscriptAction(
          container,
          workspace.id,
          item.transcript.id,
        );
        if (!outcome.ok) {
          setActionErrorFa(outcome.messageFa);
          return;
        }
        await refreshQueueAfterMutation(
          `نسخه ${toPersianDigits(outcome.data.transcript.versionNumber)} از «${outcome.data.mediaSource.title}» با موفقیت به‌عنوان نسخه فعال تنظیم شد.`,
        );
      } finally {
        setPendingActionKey(null);
      }
    });
  };

  const handleOpenArchiveTranscriptDialog = async (
    item: WorkspaceTranscriptListItemDto,
  ) => {
    if (isMutating) {
      return;
    }

    setActionErrorFa(null);
    setActionSuccessFa(null);
    setRefreshWarningFa(null);
    setArchiveTranscriptDialog({
      item,
      isInspecting: true,
      impact: null,
      inspectErrorFa: null,
    });

    const outcome = await executeInspectTranscriptArchiveImpact(
      container,
      workspace.id,
      item.transcript.id,
    );
    setArchiveTranscriptDialog((current) => {
      if (current === null || current.item.transcript.id !== item.transcript.id) {
        return current;
      }
      if (!outcome.ok) {
        return {
          ...current,
          isInspecting: false,
          impact: null,
          inspectErrorFa: outcome.messageFa,
        };
      }
      return {
        ...current,
        isInspecting: false,
        impact: outcome.data,
        inspectErrorFa: null,
      };
    });
  };

  const handleConfirmArchiveTranscript = async () => {
    if (
      archiveTranscriptDialog === null ||
      archiveTranscriptDialog.isInspecting ||
      archiveTranscriptDialog.impact === null ||
      isMutating
    ) {
      return;
    }

    const targetItem = archiveTranscriptDialog.item;

    await runWithSubmissionLock(mutationLockRef, async () => {
      setPendingActionKey(`archive-transcript:${targetItem.transcript.id}`);
      setActionSuccessFa(null);
      setActionErrorFa(null);
      setRefreshWarningFa(null);

      try {
        const outcome = await executeArchiveTranscriptAction(
          container,
          workspace.id,
          targetItem.transcript.id,
        );
        if (!outcome.ok) {
          setActionErrorFa(outcome.messageFa);
          return;
        }
        setArchiveTranscriptDialog(null);
        await refreshQueueAfterMutation(
          outcome.data.status === 'already-archived'
            ? `نسخه ${toPersianDigits(targetItem.transcript.versionNumber)} از پیش در بایگانی بود و زمان بایگانی اولیه آن حفظ شد.`
            : `نسخه ${toPersianDigits(outcome.data.transcript.versionNumber)} از «${targetItem.mediaSource.title}» بایگانی شد. بخش‌های متنی و شواهد واژگان دست‌نخورده باقی ماندند.`,
        );
      } finally {
        setPendingActionKey(null);
      }
    });
  };

  const handleOpenEditTitleDialog = (mediaSource: MediaSource) => {
    if (isMutating) {
      return;
    }
    setActionErrorFa(null);
    setActionSuccessFa(null);
    setRefreshWarningFa(null);
    setEditTitleDialog({
      mediaSource,
      draftTitle: mediaSource.title,
      validationErrorFa: null,
    });
  };

  const handleSubmitEditTitle = async (event: FormEvent) => {
    event.preventDefault();
    if (editTitleDialog === null || isMutating) {
      return;
    }

    const check = validateMediaSourceTitleDraft(editTitleDialog.draftTitle);
    if (!check.ok) {
      setEditTitleDialog((current) =>
        current === null
          ? null
          : {...current, validationErrorFa: check.errorFa},
      );
      return;
    }

    const targetSource = editTitleDialog.mediaSource;
    const validTitle = check.title;

    await runWithSubmissionLock(mutationLockRef, async () => {
      setPendingActionKey(`edit-title:${targetSource.id}`);
      setActionSuccessFa(null);
      setActionErrorFa(null);
      setRefreshWarningFa(null);

      try {
        const outcome = await executeUpdateMediaSourceTitleAction(
          container,
          workspace.id,
          targetSource.id,
          validTitle,
        );
        if (!outcome.ok) {
          setEditTitleDialog((current) =>
            current === null
              ? null
              : {...current, validationErrorFa: outcome.messageFa},
          );
          return;
        }
        setEditTitleDialog(null);
        await refreshQueueAfterMutation(
          `عنوان منبع رسانه به «${outcome.data.mediaSource.title}» تغییر یافت.`,
        );
      } finally {
        setPendingActionKey(null);
      }
    });
  };

  const handleOpenArchiveSourceDialog = async (group: MediaSourceQueueGroup) => {
    if (isMutating) {
      return;
    }

    setActionErrorFa(null);
    setActionSuccessFa(null);
    setRefreshWarningFa(null);
    setArchiveSourceDialog({
      group,
      isInspecting: true,
      impact: null,
      inspectErrorFa: null,
    });

    const outcome = await executeInspectMediaSourceArchiveImpact(
      container,
      workspace.id,
      group.mediaSource.id,
    );
    setArchiveSourceDialog((current) => {
      if (
        current === null ||
        current.group.mediaSource.id !== group.mediaSource.id
      ) {
        return current;
      }
      if (!outcome.ok) {
        return {
          ...current,
          isInspecting: false,
          impact: null,
          inspectErrorFa: outcome.messageFa,
        };
      }
      return {
        ...current,
        isInspecting: false,
        impact: outcome.data,
        inspectErrorFa: null,
      };
    });
  };

  const handleConfirmArchiveSource = async () => {
    if (
      archiveSourceDialog === null ||
      archiveSourceDialog.isInspecting ||
      archiveSourceDialog.impact === null ||
      isMutating
    ) {
      return;
    }

    const targetSource = archiveSourceDialog.group.mediaSource;

    await runWithSubmissionLock(mutationLockRef, async () => {
      setPendingActionKey(`archive-source:${targetSource.id}`);
      setActionSuccessFa(null);
      setActionErrorFa(null);
      setRefreshWarningFa(null);

      try {
        const outcome = await executeArchiveMediaSourceAction(
          container,
          workspace.id,
          targetSource.id,
        );
        if (!outcome.ok) {
          setActionErrorFa(outcome.messageFa);
          return;
        }
        setArchiveSourceDialog(null);
        await refreshQueueAfterMutation(
          outcome.data.status === 'already-archived'
            ? `منبع «${targetSource.title}» از پیش بایگانی شده بود و رونوشت‌های آن دست‌نخورده ماندند.`
            : `منبع «${outcome.data.mediaSource.title}» بایگانی شد. همه رونوشت‌ها، بخش‌ها و دسته‌های مرتبط حفظ شدند.`,
        );
      } finally {
        setPendingActionKey(null);
      }
    });
  };

  const handleRestoreMediaSource = async (group: MediaSourceQueueGroup) => {
    if (isMutating) {
      return;
    }

    await runWithSubmissionLock(mutationLockRef, async () => {
      setPendingActionKey(`restore-source:${group.mediaSource.id}`);
      setActionSuccessFa(null);
      setActionErrorFa(null);
      setRefreshWarningFa(null);

      try {
        const outcome = await executeRestoreMediaSourceAction(
          container,
          workspace.id,
          group.mediaSource.id,
        );
        if (!outcome.ok) {
          setActionErrorFa(outcome.messageFa);
          return;
        }
        await refreshQueueAfterMutation(
          outcome.data.status === 'already-active'
            ? `منبع «${group.mediaSource.title}» از پیش فعال است.`
            : `منبع «${outcome.data.mediaSource.title}» بازیابی شد. رونوشت‌های بایگانی‌شده به‌صورت خودکار تغییر یا فعال نشدند.`,
        );
      } finally {
        setPendingActionKey(null);
      }
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header & Main Filter Tabs */}
      <Card tone="ivory" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-primary-brown text-ivory flex items-center justify-center shrink-0">
              <MaterialIcon name="list_alt" className="text-[22px]" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <h1 className="text-xl font-bold text-deep-brown">
                  فهرست رونوشت‌های ذخیره‌شده
                </h1>
                <LtrText className="text-xs font-medium text-ink-secondary">
                  Transcript Library · Persisted Transcripts
                </LtrText>
              </div>
              <p className="text-xs sm:text-sm text-ink-variant leading-relaxed">
                مدیریت چرخه عمر منابع رسانه و نسخه‌های فعال، تاریخی و بایگانی‌شده
                در فضای کار{' '}
                <span className="font-semibold text-deep-brown">
                  {workspace.name}
                </span>
                .
              </p>
              <p className="text-xs text-ink-secondary tabular-nums">
                {toPersianDigits(workspaceCounts.sources)} منبع رسانه ·{' '}
                {toPersianDigits(workspaceCounts.total)} نسخه (
                {toPersianDigits(workspaceCounts.active)} فعال،{' '}
                {toPersianDigits(workspaceCounts.historical)} تاریخی،{' '}
                {toPersianDigits(workspaceCounts.archived)} بایگانی‌شده)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="secondary"
              size="sm"
              disabled={isLoading || isMutating}
              onClick={() => void loadTranscripts()}
            >
              <MaterialIcon name="refresh" className="text-[18px]" />
              <span>به‌روزرسانی</span>
            </Button>

            <Link
              to={APP_ROUTES.IMPORT}
              className="inline-flex items-center justify-center gap-2 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/35"
            >
              <MaterialIcon name="add" className="text-[18px]" />
              <span>افزودن رونوشت جدید</span>
            </Link>
          </div>
        </div>

        <SegmentedTabs
          ariaLabel="فیلتر وضعیت نسخه‌های رونوشت"
          options={QUEUE_FILTER_TABS}
          value={filterMode}
          onChange={setFilterMode}
        />

        {/* Modest Management Controls: Search, Source Kind, Source Archive, Sort, Expand/Collapse */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1 items-end">
          <div className="md:col-span-5">
            <Input
              id="queue-search-input"
              label="جستجو"
              placeholder="عنوان منبع، نشانی، نام فایل یا فرمت..."
              startIcon={<MaterialIcon name="search" className="text-[18px]" />}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>

          <div className="md:col-span-2 flex flex-col gap-1.5">
            <label
              htmlFor="queue-kind-filter"
              className="text-xs font-semibold text-ink-variant"
            >
              نوع منبع
            </label>
            <select
              id="queue-kind-filter"
              value={mediaKindFilter}
              onChange={(event) =>
                setMediaKindFilter(event.target.value as MediaSourceKindFilter)
              }
              className="w-full min-h-[48px] px-3 rounded-xl bg-ivory border border-warm-border text-xs sm:text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35 focus:border-caramel"
            >
              <option value="all">همه انواع</option>
              <option value="pasted-transcript">متن مستقیم</option>
              <option value="online-url">نشانی رسانه آنلاین</option>
              <option value="local-media">فایل رسانه محلی</option>
            </select>
          </div>

          <div className="md:col-span-2 flex flex-col gap-1.5">
            <label
              htmlFor="queue-source-archive-filter"
              className="text-xs font-semibold text-ink-variant"
            >
              وضعیت منبع
            </label>
            <select
              id="queue-source-archive-filter"
              value={mediaArchiveFilter}
              onChange={(event) =>
                setMediaArchiveFilter(
                  event.target.value as MediaSourceArchiveFilter,
                )
              }
              className="w-full min-h-[48px] px-3 rounded-xl bg-ivory border border-warm-border text-xs sm:text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35 focus:border-caramel"
            >
              <option value="all">همه منابع</option>
              <option value="active">منابع فعال</option>
              <option value="archived">منابع بایگانی‌شده</option>
            </select>
          </div>

          <div className="md:col-span-3 flex flex-col gap-1.5">
            <label
              htmlFor="queue-sort-order"
              className="text-xs font-semibold text-ink-variant"
            >
              مرتب‌سازی منابع
            </label>
            <select
              id="queue-sort-order"
              value={sortOrder}
              onChange={(event) =>
                setSortOrder(event.target.value as QueueSortOrder)
              }
              className="w-full min-h-[48px] px-3 rounded-xl bg-ivory border border-warm-border text-xs sm:text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-caramel/35 focus:border-caramel"
            >
              <option value="newest-first">جدیدترین ثبت</option>
              <option value="oldest-first">قدیمی‌ترین ثبت</option>
              <option value="source-title">عنوان منبع (الفبا)</option>
            </select>
          </div>
        </div>

        {groupedSources.length > 0 && (
          <div className="pt-2 border-t border-warm-border flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-secondary tabular-nums">
              نمایش {toPersianDigits(groupedSources.length)} گروه منبع رسانه
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleExpandAllGroups}
              >
                <MaterialIcon name="unfold_more" className="text-[16px]" />
                <span>باز کردن همه</span>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleCollapseAllGroups}
              >
                <MaterialIcon name="unfold_less" className="text-[16px]" />
                <span>بستن همه</span>
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Mutation Status Banners */}
      {actionSuccessFa !== null && (
        <StateNotice
          tone="success"
          title="عملیات موفق"
          message={actionSuccessFa}
        />
      )}

      {refreshWarningFa !== null && (
        <StateNotice
          tone="warning"
          title="هشدار همگام‌سازی فهرست"
          message={refreshWarningFa}
          action={
            <Button
              variant="secondary"
              size="sm"
              disabled={isLoading}
              onClick={() => void loadTranscripts()}
            >
              به‌روزرسانی
            </Button>
          }
        />
      )}

      {actionErrorFa !== null && (
        <StateNotice
          tone="error"
          title="خطا در انجام عملیات"
          message={actionErrorFa}
        />
      )}

      {deepLinkNoticeFa !== null && (
        <StateNotice
          tone="warning"
          title="رونوشت درخواستی در دسترس نیست"
          message={deepLinkNoticeFa}
        />
      )}

      {captureDialogState !== null && (
        <TranscriptVocabularyCaptureDialog
          workspaceId={workspace.id}
          summary={captureDialogState.summary}
          segment={captureDialogState.segment}
          selection={captureDialogState.selection}
          onClose={() => setCaptureDialogState(null)}
          onCaptureSuccess={() => {
            void loadTranscriptReaderSummary(
              container,
              workspace.id,
              captureDialogState.summary.transcript.id,
            )
              .then((refreshed) => {
                setInspectedSummary(refreshed);
              })
              .catch(() => {
                // Non-blocking refresh after successful capture.
              });
          }}
        />
      )}

      {/* Confirmation / Edit Dialogs */}
      {editTitleDialog !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-media-title-heading"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-deep-brown/35 backdrop-blur-[1px]"
        >
          <Card tone="ivory" className="w-full max-w-md space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-warm-border">
              <div className="space-y-1 min-w-0">
                <h2
                  id="edit-media-title-heading"
                  className="text-base font-bold text-deep-brown"
                >
                  ویرایش عنوان منبع رسانه
                </h2>
                <p className="text-xs text-ink-secondary">
                  تنها عنوان نمایشی منبع «{editTitleDialog.mediaSource.title}»
                  ویرایش می‌شود و نوع، نشانی و وضعیت بایگانی ثابت می‌مانند.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={isMutating}
                aria-label="بستن پنجره ویرایش عنوان"
                onClick={() => setEditTitleDialog(null)}
              >
                <MaterialIcon name="close" className="text-[18px]" />
              </Button>
            </div>

            <form
              onSubmit={(event) => void handleSubmitEditTitle(event)}
              className="space-y-4"
            >
              <Input
                id="edit-media-source-title-input"
                label="عنوان منبع رسانه *"
                value={editTitleDialog.draftTitle}
                maxLength={200}
                disabled={isMutating}
                error={editTitleDialog.validationErrorFa ?? undefined}
                onChange={(event) =>
                  setEditTitleDialog((current) =>
                    current === null
                      ? null
                      : {
                          ...current,
                          draftTitle: event.target.value,
                          validationErrorFa: null,
                        },
                  )
                }
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={isMutating}
                >
                  <MaterialIcon name="save" className="text-[16px]" />
                  <span>
                    {pendingActionKey ===
                    `edit-title:${editTitleDialog.mediaSource.id}`
                      ? 'در حال ذخیره...'
                      : 'ذخیره عنوان جدید'}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isMutating}
                  onClick={() => setEditTitleDialog(null)}
                >
                  انصراف
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {archiveTranscriptDialog !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-transcript-dialog-heading"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-deep-brown/35 backdrop-blur-[1px]"
        >
          <Card tone="ivory" className="w-full max-w-lg space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-warm-border">
              <div className="space-y-1 min-w-0">
                <h2
                  id="archive-transcript-dialog-heading"
                  className="text-base font-bold text-deep-brown"
                >
                  تأیید بایگانی رونوشت — نسخه{' '}
                  {toPersianDigits(
                    archiveTranscriptDialog.item.transcript.versionNumber,
                  )}
                </h2>
                <p className="text-xs text-ink-secondary">
                  منبع رسانه: «{archiveTranscriptDialog.item.mediaSource.title}»
                  {' · '}زبان:{' '}
                  <LtrText mono>
                    {archiveTranscriptDialog.item.transcript.language}
                  </LtrText>
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={isMutating}
                aria-label="بستن پنجره بایگانی رونوشت"
                onClick={() => setArchiveTranscriptDialog(null)}
              >
                <MaterialIcon name="close" className="text-[18px]" />
              </Button>
            </div>

            {archiveTranscriptDialog.isInspecting && (
              <StateNotice
                tone="info"
                title="در حال بررسی تأثیرات بایگانی"
                message="در حال شمارش نسخه‌های هم‌زبان و شواهد واژگان متصل به این رونوشت..."
              />
            )}

            {!archiveTranscriptDialog.isInspecting &&
              archiveTranscriptDialog.inspectErrorFa !== null && (
                <StateNotice
                  tone="error"
                  title="امکان بررسی تأثیرات وجود ندارد"
                  message={archiveTranscriptDialog.inspectErrorFa}
                />
              )}

            {!archiveTranscriptDialog.isInspecting &&
              archiveTranscriptDialog.impact !== null && (
                <div className="space-y-3 text-xs text-deep-brown leading-relaxed">
                  {(archiveTranscriptDialog.impact.isCurrentlyActive ||
                    archiveTranscriptDialog.impact
                      .willLeaveSourceWithoutActiveTranscript) && (
                    <StateNotice
                      tone="warning"
                      title="هشدار درباره نسخه فعال منبع"
                      message="بایگانی کردن نسخه فعال، هیچ نسخه قدیمی‌تری را به‌طور خودکار فعال نمی‌کند و این منبع پس از بایگانی ممکن است بدون نسخه فعال باقی بماند."
                    />
                  )}

                  <div className="rounded-xl border border-warm-border bg-surface-low p-3 space-y-1.5">
                    <p className="tabular-nums">
                      شواهد واژگان متصل به این نسخه:{' '}
                      <span className="font-bold">
                        {toPersianDigits(
                          archiveTranscriptDialog.impact
                            .linkedVocabularyOccurrenceCount,
                        )}
                      </span>
                    </p>
                    <p className="tabular-nums">
                      سایر نسخه‌های غیربایگانی هم‌زبان:{' '}
                      <span className="font-bold">
                        {toPersianDigits(
                          archiveTranscriptDialog.impact.nonArchivedSiblingCount,
                        )}
                      </span>
                    </p>
                    <p className="text-ink-variant">
                      بایگانی کردن این رونوشت غیرمخرب است: متن بخش‌ها، تبار
                      نسخه‌ها و پیوند شواهد واژگان حفظ می‌شوند و نسخه دیگری
                      به‌طور خودکار جایگزین نسخه فعال نخواهد شد.
                    </p>
                    <p className="text-[11px] text-ink-secondary">
                      توجه: آمار فوق یک نمای فوری خواندنی است و ممکن است بین
                      زمان بررسی و تأیید نهایی تغییر کند.
                    </p>
                  </div>
                </div>
              )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                variant="primary"
                size="sm"
                disabled={
                  isMutating ||
                  archiveTranscriptDialog.isInspecting ||
                  archiveTranscriptDialog.impact === null
                }
                onClick={() => void handleConfirmArchiveTranscript()}
              >
                <MaterialIcon name="archive" className="text-[16px]" />
                <span>
                  {pendingActionKey ===
                  `archive-transcript:${archiveTranscriptDialog.item.transcript.id}`
                    ? 'در حال بایگانی...'
                    : 'تأیید و بایگانی رونوشت'}
                </span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isMutating}
                onClick={() => setArchiveTranscriptDialog(null)}
              >
                انصراف
              </Button>
            </div>
          </Card>
        </div>
      )}

      {archiveSourceDialog !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-source-dialog-heading"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-deep-brown/35 backdrop-blur-[1px]"
        >
          <Card tone="ivory" className="w-full max-w-lg space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-warm-border">
              <div className="space-y-1 min-w-0">
                <h2
                  id="archive-source-dialog-heading"
                  className="text-base font-bold text-deep-brown"
                >
                  تأیید بایگانی منبع رسانه «
                  {archiveSourceDialog.group.mediaSource.title}»
                </h2>
                <p className="text-xs text-ink-secondary">
                  نوع منبع:{' '}
                  {getMediaKindLabelFa(
                    archiveSourceDialog.group.mediaSource.kind,
                  )}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={isMutating}
                aria-label="بستن پنجره بایگانی منبع"
                onClick={() => setArchiveSourceDialog(null)}
              >
                <MaterialIcon name="close" className="text-[18px]" />
              </Button>
            </div>

            {archiveSourceDialog.isInspecting && (
              <StateNotice
                tone="info"
                title="در حال بررسی موارد وابسته به منبع"
                message="در حال شمارش نسخه‌های رونوشت و دسته‌های مرتبط با این منبع رسانه..."
              />
            )}

            {!archiveSourceDialog.isInspecting &&
              archiveSourceDialog.inspectErrorFa !== null && (
                <StateNotice
                  tone="error"
                  title="خطا در بررسی تأثیرات منبع"
                  message={archiveSourceDialog.inspectErrorFa}
                />
              )}

            {!archiveSourceDialog.isInspecting &&
              archiveSourceDialog.impact !== null && (
                <div className="space-y-3 text-xs text-deep-brown leading-relaxed">
                  <div className="rounded-xl border border-warm-border bg-surface-low p-3 space-y-1.5 tabular-nums">
                    <p>
                      نسخه‌های رونوشت زیرمجموعه:{' '}
                      <span className="font-bold">
                        {toPersianDigits(
                          archiveSourceDialog.impact.transcriptCounts.total,
                        )}
                      </span>{' '}
                      (
                      {toPersianDigits(
                        archiveSourceDialog.impact.transcriptCounts.active,
                      )}{' '}
                      فعال،{' '}
                      {toPersianDigits(
                        archiveSourceDialog.impact.transcriptCounts.historical,
                      )}{' '}
                      تاریخی،{' '}
                      {toPersianDigits(
                        archiveSourceDialog.impact.transcriptCounts.archived,
                      )}{' '}
                      بایگانی‌شده)
                    </p>
                    <p>
                      دسته‌های متصل به منبع:{' '}
                      <span className="font-bold">
                        {toPersianDigits(
                          archiveSourceDialog.impact.linkedDeckCount,
                        )}
                      </span>{' '}
                      (
                      {toPersianDigits(
                        archiveSourceDialog.impact.activeLinkedDeckCount,
                      )}{' '}
                      فعال،{' '}
                      {toPersianDigits(
                        archiveSourceDialog.impact.archivedLinkedDeckCount,
                      )}{' '}
                      بایگانی‌شده)
                    </p>
                    <p>
                      شواهد واژگان در نسخه‌های این منبع:{' '}
                      <span className="font-bold">
                        {toPersianDigits(
                          archiveSourceDialog.impact
                            .linkedVocabularyOccurrenceCount,
                        )}
                      </span>
                    </p>
                    <p>
                      کارهای پردازش هوش مصنوعی (
                      <LtrText mono>aiJobs</LtrText>):{' '}
                      <span className="font-semibold text-ink-variant">
                        {archiveSourceDialog.impact.unavailableDependentCounts
                          .aiJobs === 'unavailable-no-repository-contract'
                          ? 'نامشخص / در دسترس نیست'
                          : archiveSourceDialog.impact.unavailableDependentCounts
                              .aiJobs}
                      </span>
                    </p>
                  </div>

                  <StateNotice
                    tone="warning"
                    title="توضیح پیش از بایگانی منبع"
                    message="بایگانی کردن این منبع، رونوشت‌ها، بخش‌های متنی یا اتصال دسته‌ها را حذف نمی‌کند و وضعیت رونوشت‌های زیرمجموعه را تغییر نمی‌دهد؛ اما تا زمان بازیابی منبع، امکان افزودن نسخه رونوشت جدید یا فعال‌سازی نسخه روی آن وجود نخواهد داشت."
                  />

                  <p className="text-[11px] text-ink-secondary">
                    توجه: شمارش‌های بالا یک نمای فوری خواندنی هستند و تضمین
                    تراکنشی در فاصله بررسی تا تأیید محسوب نمی‌شوند.
                  </p>
                </div>
              )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                variant="primary"
                size="sm"
                disabled={
                  isMutating ||
                  archiveSourceDialog.isInspecting ||
                  archiveSourceDialog.impact === null
                }
                onClick={() => void handleConfirmArchiveSource()}
              >
                <MaterialIcon name="inventory_2" className="text-[16px]" />
                <span>
                  {pendingActionKey ===
                  `archive-source:${archiveSourceDialog.group.mediaSource.id}`
                    ? 'در حال بایگانی...'
                    : 'تأیید و بایگانی منبع'}
                </span>
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isMutating}
                onClick={() => setArchiveSourceDialog(null)}
              >
                انصراف
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Loading State */}
      {isLoading && (
        <Card tone="ivory">
          <StateNotice
            tone="info"
            title="در حال بارگذاری رونوشت‌های محلی"
            message="در حال خواندن منابع رسانه و نسخه‌های رونوشت از حافظه محلی..."
          />
        </Card>
      )}

      {/* Load Error State */}
      {!isLoading && loadErrorFa !== null && (
        <Card tone="ivory" className="space-y-3">
          <StateNotice
            tone="error"
            title="خطا در خواندن فهرست رونوشت‌ها"
            message={loadErrorFa}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadTranscripts()}
          >
            <MaterialIcon name="refresh" className="text-[16px]" />
            <span>تلاش مجدد</span>
          </Button>
        </Card>
      )}

      {/* Completely Empty Workspace */}
      {!isLoading && loadErrorFa === null && items.length === 0 && (
        <Card tone="ivory" className="space-y-4">
          <StateNotice
            tone="info"
            title="هنوز رونوشتی در این فضای کار ثبت نشده است"
            message="برای شروع، از بخش مرکز بارگذاری یک متن ساده یا فایل TXT، SRT یا VTT را وارد و ثبت کنید."
            action={
              <Link
                to={APP_ROUTES.IMPORT}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold whitespace-nowrap transition-colors"
              >
                <MaterialIcon name="add_circle" className="text-[16px]" />
                <span>رفتن به مرکز بارگذاری</span>
              </Link>
            }
          />
        </Card>
      )}

      {/* Empty Filter State */}
      {!isLoading &&
        loadErrorFa === null &&
        items.length > 0 &&
        groupedSources.length === 0 && (
          <Card tone="ivory" className="space-y-3">
            <StateNotice
              tone="info"
              title={
                hasSecondaryFilters
                  ? 'نتیجه‌ای با فیلترهای جستجو یافت نشد'
                  : getFilterEmptyNotice(filterMode).title
              }
              message={
                hasSecondaryFilters
                  ? 'هیچ منبع یا نسخه‌ای با متن جستجو و فیلترهای نوع/وضعیت منبع مطابقت ندارد.'
                  : getFilterEmptyNotice(filterMode).message
              }
              action={
                (hasSecondaryFilters || filterMode !== 'all') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleResetFilters}
                  >
                    پاک‌کردن فیلترها
                  </Button>
                )
              }
            />
          </Card>
        )}

      {/* Source-Aware Grouped Queue */}
      {!isLoading && loadErrorFa === null && groupedSources.length > 0 && (
        <div className="flex flex-col gap-4">
          {groupedSources.map((group) => {
            const isExpanded = !collapsedSourceIds.has(group.mediaSource.id);
            const sourceBadge = getSourceStatusBadge(
              group.isMediaSourceArchived,
            );
            const isRestoringSource =
              pendingActionKey === `restore-source:${group.mediaSource.id}`;

            return (
              <Card
                key={group.mediaSource.id}
                tone={group.isMediaSourceArchived ? 'subtle' : 'ivory'}
                className="p-0 overflow-hidden"
              >
                {/* Source Group Header */}
                <div className="p-4 sm:p-5 bg-surface-low/70 border-b border-warm-border space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          aria-controls={`source-group-panel-${group.mediaSource.id}`}
                          onClick={() => toggleSourceGroup(group.mediaSource.id)}
                          className="inline-flex items-center gap-1.5 text-start font-bold text-base text-deep-brown hover:text-primary-brown cursor-pointer rounded-lg px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/35"
                        >
                          <MaterialIcon
                            name={isExpanded ? 'expand_more' : 'chevron_left'}
                            className="text-[20px] text-medium-brown shrink-0"
                          />
                          <span className="break-words">
                            {group.mediaSource.title}
                          </span>
                        </button>

                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border text-[11px] font-semibold ${sourceBadge.className}`}
                        >
                          <MaterialIcon
                            name={sourceBadge.icon}
                            className="text-[14px]"
                          />
                          <span>{sourceBadge.labelFa}</span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
                        <span className="inline-flex items-center gap-1">
                          <MaterialIcon
                            name={getMediaKindIcon(group.mediaSource.kind)}
                            className="text-[15px]"
                          />
                          <span>
                            {getMediaKindLabelFa(group.mediaSource.kind)}
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {toPersianDigits(group.items.length)} نسخه در این نما
                          {group.items.length !== group.totalVersionsInSource &&
                            ` از کل ${toPersianDigits(group.totalVersionsInSource)} نسخه`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          خلاصه منبع: {toPersianDigits(group.activeCount)} فعال،{' '}
                          {toPersianDigits(group.historicalCount)} تاریخی،{' '}
                          {toPersianDigits(group.archivedCount)} بایگانی‌شده
                        </span>
                      </div>

                      {group.mediaSource.sourceUrl !== null && (
                        <LtrText
                          as="p"
                          className="text-[11px] text-ink-secondary break-all"
                        >
                          {group.mediaSource.sourceUrl}
                        </LtrText>
                      )}
                      {group.mediaSource.localFileName !== null && (
                        <LtrText
                          as="p"
                          mono
                          className="text-[11px] text-ink-secondary break-all"
                        >
                          {group.mediaSource.localFileName}
                        </LtrText>
                      )}
                    </div>

                    {/* MediaSource Management Actions */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isMutating}
                        onClick={() =>
                          handleOpenEditTitleDialog(group.mediaSource)
                        }
                      >
                        <MaterialIcon name="edit" className="text-[16px]" />
                        <span>ویرایش عنوان</span>
                      </Button>

                      {!group.isMediaSourceArchived ? (
                        <>
                          <Link
                            to={buildAddVersionImportUrl(group.mediaSource.id)}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-primary-brown hover:bg-deep-brown text-ivory text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/35"
                          >
                            <MaterialIcon
                              name="playlist_add"
                              className="text-[16px]"
                            />
                            <span>افزودن نسخه جدید</span>
                          </Link>

                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isMutating}
                            onClick={() =>
                              void handleOpenArchiveSourceDialog(group)
                            }
                          >
                            <MaterialIcon
                              name="inventory_2"
                              className="text-[16px]"
                            />
                            <span>بایگانی منبع</span>
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isMutating}
                          onClick={() => void handleRestoreMediaSource(group)}
                        >
                          <MaterialIcon
                            name="unarchive"
                            className="text-[16px]"
                          />
                          <span>
                            {isRestoringSource
                              ? 'در حال بازیابی...'
                              : 'بازیابی منبع'}
                          </span>
                        </Button>
                      )}
                    </div>
                  </div>

                  {group.isMediaSourceArchived && (
                    <p className="text-[11px] text-ink-variant bg-surface-secondary/70 border border-warm-border rounded-lg px-3 py-2 leading-relaxed">
                      این منبع در بایگانی است؛ افزودن نسخه جدید یا تغییر نسخه
                      فعال تا زمان بازیابی مجاز نیست. بازیابی منبع هیچ رونوشت
                      بایگانی‌شده‌ای را به‌طور خودکار بازیابی یا فعال نمی‌کند.
                    </p>
                  )}
                </div>

                {/* Sorted Transcript Versions Under Source */}
                {isExpanded && (
                  <div
                    id={`source-group-panel-${group.mediaSource.id}`}
                    className="divide-y divide-warm-border"
                  >
                    {group.items.map((item) => {
                      const statusBadge = getTranscriptStatusBadge(
                        item.transcriptState,
                      );
                      const isInspecting =
                        inspectedTranscriptId === item.transcript.id;
                      const isActivating =
                        pendingActionKey === `activate:${item.transcript.id}`;
                      const isHighlighted =
                        highlightedTranscriptId === item.transcript.id;
                      const parentItem =
                        item.transcript.parentTranscriptId !== null
                          ? allItemsById.get(item.transcript.parentTranscriptId)
                          : undefined;

                      return (
                        <div
                          key={item.transcript.id}
                          id={`transcript-row-${item.transcript.id}`}
                          className={`p-4 sm:p-5 flex flex-col gap-3 transition-colors ${
                            isHighlighted ? 'bg-warning-surface/35' : ''
                          }`}
                        >
                          <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                            <div className="space-y-1.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-deep-brown tabular-nums">
                                  نسخه{' '}
                                  {toPersianDigits(
                                    item.transcript.versionNumber,
                                  )}
                                </span>

                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg border text-xs font-semibold ${statusBadge.className}`}
                                >
                                  <MaterialIcon
                                    name={statusBadge.icon}
                                    className="text-[15px]"
                                  />
                                  <span>{statusBadge.labelFa}</span>
                                </span>

                                {group.isMediaSourceArchived && (
                                  <span className="text-[11px] font-medium text-ink-secondary">
                                    (زیرمجموعه منبع بایگانی‌شده)
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-secondary">
                                <span>
                                  زبان:{' '}
                                  <LtrText
                                    mono
                                    className="font-semibold text-deep-brown"
                                  >
                                    {item.transcript.language}
                                  </LtrText>
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {getTranscriptFormatLabelFa(
                                    item.transcript.format,
                                  )}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {toPersianDigits(
                                    item.transcript.segmentCount,
                                  )}{' '}
                                  بخش
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  ثبت:{' '}
                                  {formatIsoDateFa(
                                    item.transcript.createdAtIso,
                                  )}
                                </span>
                                {item.transcript.archive.isArchived &&
                                  item.transcript.archive.archivedAtIso !==
                                    null && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>
                                        بایگانی:{' '}
                                        {formatIsoDateFa(
                                          item.transcript.archive.archivedAtIso,
                                        )}
                                      </span>
                                    </>
                                  )}
                              </div>

                              {item.transcript.parentTranscriptId !== null && (
                                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-variant">
                                  <MaterialIcon
                                    name="subdirectory_arrow_left"
                                    className="text-[15px] text-medium-brown"
                                  />
                                  <span>
                                    نسخه والد:{' '}
                                    {parentItem !== undefined
                                      ? `نسخه ${toPersianDigits(parentItem.transcript.versionNumber)}`
                                      : 'نسخه قبلی'}
                                  </span>
                                  <LtrText
                                    mono
                                    className="text-[11px] text-ink-secondary"
                                  >
                                    {item.transcript.parentTranscriptId}
                                  </LtrText>
                                  {parentItem !== undefined && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleNavigateToParent(
                                          parentItem.transcript.id,
                                        )
                                      }
                                      className="text-xs font-semibold text-primary-brown hover:text-deep-brown underline underline-offset-4 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-brown/35 rounded"
                                    >
                                      رفتن به نسخه والد
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Transcript Row Actions */}
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {item.transcriptState === 'historical' && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={
                                    isMutating || group.isMediaSourceArchived
                                  }
                                  title={
                                    group.isMediaSourceArchived
                                      ? 'تا زمانی که منبع رسانه در بایگانی است امکان فعال‌سازی وجود ندارد.'
                                      : undefined
                                  }
                                  onClick={() =>
                                    void handleActivateTranscript(item)
                                  }
                                >
                                  <MaterialIcon
                                    name="check_circle"
                                    className="text-[16px]"
                                  />
                                  <span>
                                    {isActivating
                                      ? 'در حال فعال‌سازی...'
                                      : 'فعال‌سازی این نسخه'}
                                  </span>
                                </Button>
                              )}

                              {!item.isTranscriptArchived && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isMutating}
                                  onClick={() =>
                                    void handleOpenArchiveTranscriptDialog(item)
                                  }
                                >
                                  <MaterialIcon
                                    name="archive"
                                    className="text-[16px]"
                                  />
                                  <span>بایگانی رونوشت</span>
                                </Button>
                              )}

                              <Button
                                variant={isInspecting ? 'primary' : 'secondary'}
                                size="sm"
                                onClick={() =>
                                  void handleInspectSegments(item.transcript.id)
                                }
                              >
                                <MaterialIcon
                                  name={
                                    isInspecting ? 'expand_less' : 'visibility'
                                  }
                                  className="text-[16px]"
                                />
                                <span>
                                  {isInspecting
                                    ? 'بستن بخش‌ها'
                                    : 'مشاهده متن و بخش‌ها'}
                                </span>
                              </Button>
                            </div>
                          </div>

                          {isInspecting && selectedItem !== null && (
                            <div className="pt-3 border-t border-warm-border space-y-2.5">
                              <TranscriptReaderPanel
                                summary={inspectedSummary}
                                isLoading={isLoadingSummary}
                                errorFa={summaryErrorFa}
                                onRetry={() =>
                                  void openTranscriptReader(item.transcript.id)
                                }
                                selectedSegmentId={selectedSegmentId}
                                focusedOccurrenceId={focusedOccurrenceId}
                                activeSiblingTranscript={
                                  activeSiblingForSelected
                                }
                                targetSegmentNoticeFa={targetSegmentNoticeFa}
                                onSelectSegment={setSelectedSegmentId}
                                onNavigateToActiveTranscript={
                                  handleNavigateToActiveSibling
                                }
                                onRequestCaptureSelection={(
                                  segment,
                                  selection,
                                ) => {
                                  if (inspectedSummary === null) {
                                    return;
                                  }
                                  setCaptureDialogState({
                                    summary: inspectedSummary,
                                    segment,
                                    selection,
                                  });
                                }}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TranscriptQueueWorkspace() {
  return (
    <WorkspaceSessionGate>
      {(workspace) => <TranscriptQueueWorkspaceContent workspace={workspace} />}
    </WorkspaceSessionGate>
  );
}
