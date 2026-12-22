import {LtrText, toPersianDigits} from '../../../shared';
import {formatTranscriptTimestampMs} from '../transcriptImportHelpers';

export interface PreviewableTranscriptSegment {
  readonly id?: string;
  readonly segmentIndex: number;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly speaker: string | null;
  readonly text: string;
}

export interface TranscriptSegmentsPreviewProps {
  readonly segments: readonly PreviewableTranscriptSegment[];
  readonly maxHeightClassName?: string;
}

export function TranscriptSegmentsPreview({
  segments,
  maxHeightClassName = 'max-h-96',
}: TranscriptSegmentsPreviewProps) {
  if (segments.length === 0) {
    return (
      <p className="text-xs text-ink-secondary py-3">
        هیچ بخشی برای نمایش وجود ندارد.
      </p>
    );
  }

  return (
    <div
      className={`overflow-y-auto border border-warm-border rounded-xl bg-surface-low divide-y divide-warm-border ${maxHeightClassName}`}
    >
      {segments.map((segment) => {
        const hasTiming = segment.startMs !== null && segment.endMs !== null;
        return (
          <div
            key={segment.id ?? `seg-${segment.segmentIndex}`}
            className="px-3.5 py-2.5 flex flex-col gap-1.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-secondary">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-deep-brown tabular-nums">
                  بخش {toPersianDigits(segment.segmentIndex + 1)}
                </span>
                {segment.speaker !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <LtrText className="font-semibold text-primary-brown">
                      {segment.speaker}
                    </LtrText>
                  </>
                )}
              </div>

              {hasTiming ? (
                <LtrText mono className="text-[11px] text-medium-brown">
                  {formatTranscriptTimestampMs(segment.startMs)} →{' '}
                  {formatTranscriptTimestampMs(segment.endMs)}
                </LtrText>
              ) : (
                <span className="text-[11px] text-ink-muted">بدون زمان‌بندی</span>
              )}
            </div>

            <LtrText
              as="p"
              className="block w-full text-start text-sm text-ink-primary leading-relaxed whitespace-pre-wrap break-words"
            >
              {segment.text}
            </LtrText>
          </div>
        );
      })}
    </div>
  );
}
