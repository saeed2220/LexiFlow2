import {
  addOccurrenceToVocabularyInputSchema,
  createVocabularyWithOccurrenceInputSchema,
  getLearningErrorMessageFa,
  LearningWorkflowError,
  type AddOccurrenceToVocabularyInputDto,
  type ApplicationContainer,
  type CreateVocabularyWithOccurrenceInputDto,
  type TranscriptSegmentNavigationRefDto,
  type TranscriptVocabularySummaryDto,
  type VocabularyOccurrenceDetailDto,
} from '../../application';
import {
  isValidUtf16ScalarBoundary,
  validateSegmentBackedOccurrenceSpan,
  type CefrLevel,
  type TranscriptSegment,
  type VocabularyCategory,
} from '../../domain';
import {APP_ROUTES} from '../../shared';

export interface TranscriptTextSelection {
  readonly transcriptId: string;
  readonly segmentId: string;
  readonly segmentIndex: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly selectedText: string;
  readonly contextSnippetEn: string;
}

export interface SegmentHighlightSlice {
  readonly key: string;
  readonly text: string;
  readonly isHighlighted: boolean;
  readonly isFocused: boolean;
  readonly occurrenceIds: readonly string[];
}

export interface SegmentWordToken {
  readonly tokenIndex: number;
  readonly text: string;
  readonly startOffset: number;
  readonly endOffset: number;
}

export interface CaptureVocabularyFormValues {
  readonly writtenForm: string;
  readonly senseIndexText: string;
  readonly partOfSpeech: string;
  readonly persianMeaning: string;
  readonly category: VocabularyCategory;
  readonly cefrLevel: CefrLevel;
  readonly usageNoteFa: string;
  readonly ipa: string;
  readonly contextTranslationFa: string;
}

export interface CaptureVocabularyFormErrors {
  readonly writtenForm?: string;
  readonly senseIndexText?: string;
  readonly partOfSpeech?: string;
  readonly persianMeaning?: string;
  readonly usageNoteFa?: string;
  readonly ipa?: string;
  readonly contextTranslationFa?: string;
  readonly selection?: string;
}

export interface QueueTranscriptNavigationParams {
  readonly mediaSourceId: string | null;
  readonly transcriptId: string | null;
  readonly segmentId: string | null;
  readonly occurrenceId: string | null;
}

export function createInitialCaptureVocabularyFormValues(
  selectedText: string,
): CaptureVocabularyFormValues {
  return {
    writtenForm: selectedText.trim(),
    senseIndexText: '1',
    partOfSpeech: 'noun',
    persianMeaning: '',
    category: 'word',
    cefrLevel: 'B1',
    usageNoteFa: '',
    ipa: '',
    contextTranslationFa: '',
  };
}

/**
 * Validates that `[startOffset, endOffset)` defines a valid non-empty UTF-16
 * scalar-aligned span in `segment.text` whose trimmed slice equals `selectedText.trim()`.
 */
export function validateTranscriptTextSelection(
  segment: Pick<
    TranscriptSegment,
    'id' | 'workspaceId' | 'transcriptId' | 'segmentIndex' | 'text'
  >,
  startOffset: number,
  endOffset: number,
  selectedText?: string,
):
  | {readonly ok: true; readonly selection: TranscriptTextSelection}
  | {readonly ok: false; readonly messageFa: string} {
  if (
    !Number.isInteger(startOffset) ||
    !Number.isInteger(endOffset) ||
    startOffset < 0 ||
    endOffset > segment.text.length ||
    endOffset <= startOffset
  ) {
    return {
      ok: false,
      messageFa: 'ابتدا یک واژه یا عبارت معتبر از متن همین بخش انتخاب کنید.',
    };
  }

  if (
    !isValidUtf16ScalarBoundary(segment.text, startOffset) ||
    !isValidUtf16ScalarBoundary(segment.text, endOffset)
  ) {
    return {
      ok: false,
      messageFa:
        'محدوده انتخاب‌شده بخشی از یک کاراکتر مرکب (UTF-16) را قطع می‌کند. لطفاً متن را دوباره انتخاب کنید.',
    };
  }

  const rawSlice = segment.text.slice(startOffset, endOffset);
  let trimmedStart = startOffset;
  let trimmedEnd = endOffset;

  const leadingWs = rawSlice.match(/^\s+/)?.[0].length ?? 0;
  trimmedStart += leadingWs;
  const trailingWs =
    trimmedEnd > trimmedStart
      ? rawSlice.slice(leadingWs).match(/\s+$/)?.[0].length ?? 0
      : 0;
  trimmedEnd -= trailingWs;

  if (trimmedEnd <= trimmedStart) {
    return {
      ok: false,
      messageFa:
        'محدوده انتخاب‌شده تنها شامل فاصله خالی است. لطفاً یک واژه یا عبارت انتخاب کنید.',
    };
  }

  if (
    !isValidUtf16ScalarBoundary(segment.text, trimmedStart) ||
    !isValidUtf16ScalarBoundary(segment.text, trimmedEnd)
  ) {
    return {
      ok: false,
      messageFa:
        'محدوده انتخاب‌شده بخشی از یک کاراکتر مرکب (UTF-16) را قطع می‌کند.',
    };
  }

  const exactSlice = segment.text.slice(trimmedStart, trimmedEnd);
  if (exactSlice.trim().length === 0) {
    return {
      ok: false,
      messageFa: 'متن انتخاب‌شده نمی‌تواند خالی باشد.',
    };
  }

  if (exactSlice.length > 500) {
    return {
      ok: false,
      messageFa: 'عبارت انتخاب‌شده نباید بیش از ۵۰۰ نویسه باشد.',
    };
  }

  if (selectedText !== undefined && selectedText.trim() !== exactSlice) {
    return {
      ok: false,
      messageFa:
        'متن انتخاب‌شده با موقعیت اصلی خود در متن بخش هم‌خوانی ندارد. لطفاً دوباره انتخاب کنید.',
    };
  }

  const spanCheck = validateSegmentBackedOccurrenceSpan(
    {
      workspaceId: segment.workspaceId,
      transcriptId: segment.transcriptId,
      transcriptSegmentId: segment.id,
      startOffset: trimmedStart,
      endOffset: trimmedEnd,
      contextSnippetEn: segment.text,
    },
    segment,
    true,
  );

  if (!spanCheck.ok) {
    return {
      ok: false,
      messageFa: 'بازه انتخاب‌شده با متن بخش رونوشت هم‌خوانی ندارد.',
    };
  }

  return {
    ok: true,
    selection: {
      transcriptId: segment.transcriptId,
      segmentId: segment.id,
      segmentIndex: segment.segmentIndex,
      startOffset: trimmedStart,
      endOffset: trimmedEnd,
      selectedText: exactSlice,
      contextSnippetEn: segment.text,
    },
  };
}

/**
 * Extracts exact UTF-16 code-unit offsets from a DOM Selection relative to
 * `segment.text` when the segment text container holds strictly `segment.text`
 * (optionally wrapped in `<mark>` slices without extra characters).
 */
export function extractSelectionOffsetsFromSegmentElement(
  containerElement: Node,
  segment: Pick<
    TranscriptSegment,
    'id' | 'workspaceId' | 'transcriptId' | 'segmentIndex' | 'text'
  >,
  selection: Selection | null,
):
  | {readonly ok: true; readonly selection: TranscriptTextSelection}
  | {readonly ok: false; readonly reason: 'empty' | 'cross-segment' | 'invalid'; readonly messageFa: string} {
  if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
    return {
      ok: false,
      reason: 'empty',
      messageFa: 'ابتدا یک واژه یا عبارت را درون متن همین بخش انتخاب کنید.',
    };
  }

  const range = selection.getRangeAt(0);
  if (
    !containerElement.contains(range.startContainer) ||
    !containerElement.contains(range.endContainer)
  ) {
    return {
      ok: false,
      reason: 'cross-segment',
      messageFa:
        'انتخاب متن باید تنها درون یک بخش انجام شود و از مرز بین دو بخش عبور نکند.',
    };
  }

  const doc = containerElement.ownerDocument ?? document;
  const showTextFilter =
    typeof NodeFilter !== 'undefined' ? NodeFilter.SHOW_TEXT : 4;
  const walker = doc.createTreeWalker(containerElement, showTextFilter);
  let concatenated = '';
  let rawStart: number | null = null;
  let rawEnd: number | null = null;

  const resolveBoundaryOffset = (
    targetNode: Node,
    targetOffset: number,
  ): number | null => {
    if (targetNode === containerElement) {
      let charsBefore = 0;
      const children = containerElement.childNodes;
      for (let i = 0; i < Math.min(targetOffset, children.length); i += 1) {
        charsBefore += children[i]?.textContent?.length ?? 0;
      }
      return charsBefore;
    }
    return null;
  };

  let currentNode = walker.nextNode();
  while (currentNode !== null) {
    const nodeText = currentNode.textContent ?? '';
    const nodeStart = concatenated.length;

    if (currentNode === range.startContainer) {
      rawStart = nodeStart + range.startOffset;
    }
    if (currentNode === range.endContainer) {
      rawEnd = nodeStart + range.endOffset;
    }

    concatenated += nodeText;
    currentNode = walker.nextNode();
  }

  if (rawStart === null) {
    rawStart = resolveBoundaryOffset(range.startContainer, range.startOffset);
  }
  if (rawEnd === null) {
    rawEnd = resolveBoundaryOffset(range.endContainer, range.endOffset);
  }

  if (concatenated !== segment.text || rawStart === null || rawEnd === null) {
    return {
      ok: false,
      reason: 'invalid',
      messageFa:
        'تطبیق موقعیت انتخاب‌شده با متن اصلی بخش برقرار نشد. لطفاً دوباره انتخاب کنید.',
    };
  }

  const start = Math.min(rawStart, rawEnd);
  const end = Math.max(rawStart, rawEnd);
  const validated = validateTranscriptTextSelection(segment, start, end);
  if (!validated.ok) {
    return {
      ok: false,
      reason: 'invalid',
      messageFa: validated.messageFa,
    };
  }

  return validated;
}

/**
 * Splits `segmentText` into contiguous UTF-16 slices preserving every character
 * identically (including overlapping occurrence highlights), so concatenating
 * all slice `.text` fields strictly equals `segmentText`.
 */
export function splitSegmentTextWithHighlights(
  segmentText: string,
  occurrences: readonly VocabularyOccurrenceDetailDto[],
  focusedOccurrenceId: string | null = null,
): readonly SegmentHighlightSlice[] {
  if (segmentText.length === 0) {
    return [];
  }

  const validSpans = occurrences
    .map((detail) => detail.occurrence)
    .filter(
      (occ) =>
        occ.startOffset >= 0 &&
        occ.endOffset > occ.startOffset &&
        occ.endOffset <= segmentText.length &&
        isValidUtf16ScalarBoundary(segmentText, occ.startOffset) &&
        isValidUtf16ScalarBoundary(segmentText, occ.endOffset),
    );

  if (validSpans.length === 0) {
    return [
      {
        key: `slice-0-${segmentText.length}`,
        text: segmentText,
        isHighlighted: false,
        isFocused: false,
        occurrenceIds: [],
      },
    ];
  }

  const breakpoints = new Set<number>([0, segmentText.length]);
  for (const occ of validSpans) {
    breakpoints.add(occ.startOffset);
    breakpoints.add(occ.endOffset);
  }
  const sortedPoints = Array.from(breakpoints).sort((a, b) => a - b);

  const slices: SegmentHighlightSlice[] = [];
  for (let i = 0; i < sortedPoints.length - 1; i += 1) {
    const start = sortedPoints[i]!;
    const end = sortedPoints[i + 1]!;
    if (end <= start) {
      continue;
    }

    const covering = validSpans.filter(
      (occ) => occ.startOffset <= start && occ.endOffset >= end,
    );
    const occurrenceIds = covering.map((occ) => occ.id);
    const isFocused =
      focusedOccurrenceId !== null &&
      occurrenceIds.includes(focusedOccurrenceId);

    slices.push({
      key: `slice-${start}-${end}`,
      text: segmentText.slice(start, end),
      isHighlighted: occurrenceIds.length > 0,
      isFocused,
      occurrenceIds,
    });
  }

  return slices;
}

/**
 * Extracts non-whitespace token spans from `segmentText` with exact UTF-16
 * offsets that never split a surrogate pair, enabling keyboard/touch fallback
 * range selection without relying on fragile DOM approximations.
 */
export function extractSegmentWordTokens(
  segmentText: string,
): readonly SegmentWordToken[] {
  const tokens: SegmentWordToken[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null = regex.exec(segmentText);
  let tokenIndex = 0;
  while (match !== null) {
    const startOffset = match.index;
    const endOffset = startOffset + match[0].length;
    if (
      isValidUtf16ScalarBoundary(segmentText, startOffset) &&
      isValidUtf16ScalarBoundary(segmentText, endOffset)
    ) {
      tokens.push({
        tokenIndex,
        text: match[0],
        startOffset,
        endOffset,
      });
      tokenIndex += 1;
    }
    match = regex.exec(segmentText);
  }
  return tokens;
}

export function validateCaptureVocabularyForm(
  values: CaptureVocabularyFormValues,
  selection: TranscriptTextSelection | null,
  segment: Pick<
    TranscriptSegment,
    'id' | 'workspaceId' | 'transcriptId' | 'segmentIndex' | 'text'
  > | null,
): CaptureVocabularyFormErrors {
  const errors: Record<string, string> = {};

  if (selection === null || segment === null) {
    errors.selection =
      'بازه متن انتخاب‌شده در دسترس نیست. لطفاً دوباره متن را انتخاب کنید.';
  } else {
    const spanCheck = validateTranscriptTextSelection(
      segment,
      selection.startOffset,
      selection.endOffset,
      selection.selectedText,
    );
    if (!spanCheck.ok) {
      errors.selection = spanCheck.messageFa;
    }
  }

  const written = values.writtenForm.trim();
  if (written.length === 0) {
    errors.writtenForm = 'عبارت انگلیسی را وارد کنید.';
  } else if (written.length > 200) {
    errors.writtenForm = 'عبارت انگلیسی نباید بیش از ۲۰۰ نویسه باشد.';
  }

  const parsedSense = Number(values.senseIndexText.trim());
  if (
    values.senseIndexText.trim().length === 0 ||
    !Number.isInteger(parsedSense) ||
    parsedSense < 1
  ) {
    errors.senseIndexText = 'شماره معنا باید یک عدد صحیح بزرگ‌تر از صفر باشد.';
  }

  const pos = values.partOfSpeech.trim();
  if (pos.length === 0) {
    errors.partOfSpeech = 'نقش دستوری (مثلاً noun یا verb) را وارد کنید.';
  } else if (pos.length > 40) {
    errors.partOfSpeech = 'نقش دستوری نباید بیش از ۴۰ نویسه باشد.';
  }

  const meaning = values.persianMeaning.trim();
  if (meaning.length === 0) {
    errors.persianMeaning = 'معنی فارسی واژه را وارد کنید.';
  } else if (meaning.length > 500) {
    errors.persianMeaning = 'معنی فارسی نباید بیش از ۵۰۰ نویسه باشد.';
  }

  if (values.usageNoteFa.trim().length > 500) {
    errors.usageNoteFa = 'یادداشت کاربردی نباید بیش از ۵۰۰ نویسه باشد.';
  }

  if (values.ipa.trim().length > 120) {
    errors.ipa = 'آوانگاری IPA نباید بیش از ۱۲۰ نویسه باشد.';
  }

  if (values.contextTranslationFa.trim().length > 1000) {
    errors.contextTranslationFa = 'ترجمه جمله نباید بیش از ۱۰۰۰ نویسه باشد.';
  }

  return errors;
}

export function buildCreateVocabularyWithOccurrenceInput(
  workspaceId: string,
  selection: TranscriptTextSelection,
  values: CaptureVocabularyFormValues,
  options?: {readonly onExistingSense?: 'reject' | 'reuse-active'},
):
  | {readonly ok: true; readonly dto: CreateVocabularyWithOccurrenceInputDto}
  | {readonly ok: false; readonly messageFa: string} {
  const candidate: CreateVocabularyWithOccurrenceInputDto = {
    workspaceId,
    writtenForm: values.writtenForm.trim(),
    language: 'en',
    senseIndex: Number(values.senseIndexText.trim()),
    partOfSpeech: values.partOfSpeech.trim(),
    persianMeaning: values.persianMeaning.trim(),
    category: values.category,
    cefrLevel: values.cefrLevel,
    usageNoteFa:
      values.usageNoteFa.trim().length > 0 ? values.usageNoteFa.trim() : null,
    ipa: values.ipa.trim().length > 0 ? values.ipa.trim() : null,
    transcriptId: selection.transcriptId,
    transcriptSegmentId: selection.segmentId,
    startOffset: selection.startOffset,
    endOffset: selection.endOffset,
    selectedText: selection.selectedText,
    contextSnippetEn: selection.contextSnippetEn.trim(),
    contextTranslationFa:
      values.contextTranslationFa.trim().length > 0
        ? values.contextTranslationFa.trim()
        : null,
    ...(options?.onExistingSense !== undefined
      ? {onExistingSense: options.onExistingSense}
      : {}),
  };

  const parsed = createVocabularyWithOccurrenceInputSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      messageFa: 'اطلاعات فرم یا محدوده انتخاب‌شده برای ثبت واژه معتبر نیست.',
    };
  }

  return {ok: true, dto: candidate};
}

export function buildAddOccurrenceToVocabularyInput(
  workspaceId: string,
  vocabularyItemId: string,
  selection: TranscriptTextSelection,
  contextTranslationFa: string,
):
  | {readonly ok: true; readonly dto: AddOccurrenceToVocabularyInputDto}
  | {readonly ok: false; readonly messageFa: string} {
  const candidate: AddOccurrenceToVocabularyInputDto = {
    workspaceId,
    vocabularyItemId,
    transcriptId: selection.transcriptId,
    transcriptSegmentId: selection.segmentId,
    startOffset: selection.startOffset,
    endOffset: selection.endOffset,
    selectedText: selection.selectedText,
    contextSnippetEn: selection.contextSnippetEn.trim(),
    contextTranslationFa:
      contextTranslationFa.trim().length > 0
        ? contextTranslationFa.trim()
        : null,
  };

  const parsed = addOccurrenceToVocabularyInputSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      messageFa: 'اطلاعات انتخاب‌شده برای اتصال به واژه موجود معتبر نیست.',
    };
  }

  return {ok: true, dto: candidate};
}

export function buildQueueTranscriptNavigationUrl(
  navRef: TranscriptSegmentNavigationRefDto,
  occurrenceId?: string,
): string {
  const params = new URLSearchParams();
  params.set('mediaSourceId', navRef.mediaSourceId);
  params.set('transcriptId', navRef.transcriptId);
  params.set('segmentId', navRef.transcriptSegmentId);
  if (occurrenceId !== undefined && occurrenceId.trim().length > 0) {
    params.set('occurrenceId', occurrenceId.trim());
  }
  return `${APP_ROUTES.QUEUE}?${params.toString()}`;
}

export function parseQueueTranscriptNavigationParams(
  searchParams: URLSearchParams,
): QueueTranscriptNavigationParams {
  const readParam = (key: string): string | null => {
    const val = searchParams.get(key);
    if (val === null) {
      return null;
    }
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  return {
    mediaSourceId: readParam('mediaSourceId'),
    transcriptId: readParam('transcriptId'),
    segmentId: readParam('segmentId'),
    occurrenceId: readParam('occurrenceId'),
  };
}

export async function loadTranscriptReaderSummary(
  container: Pick<ApplicationContainer, 'vocabularyTranscriptUseCase'>,
  workspaceId: string,
  transcriptId: string,
): Promise<TranscriptVocabularySummaryDto> {
  return container.vocabularyTranscriptUseCase.listTranscriptVocabularySummary({
    workspaceId,
    transcriptId,
  });
}

export function getVocabularyCaptureErrorInfo(error: unknown): {
  readonly code: string;
  readonly messageFa: string;
} {
  if (error instanceof LearningWorkflowError) {
    return {
      code: error.storageCode ?? error.code,
      messageFa: error.messageFa,
    };
  }
  return {
    code: 'UNEXPECTED_ERROR',
    messageFa: getLearningErrorMessageFa(error),
  };
}
