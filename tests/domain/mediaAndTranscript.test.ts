import {describe, expect, it} from 'vitest';
import {
  ACTIVE_ARCHIVE_METADATA,
  createArchivedMetadata,
  isMediaSourceActive,
  isTranscriptActive,
  isValidUtf16ScalarBoundary,
  normalizeMediaSourceUrl,
  validateSegmentBackedOccurrenceSpan,
  type MediaSource,
  type Transcript,
} from '../../src/domain';

describe('Stage 3.2 Domain: MediaSource, Transcript & UTF-16 Occurrence Span Contracts', () => {
  it('validates and normalizes http/https URLs while rejecting unsafe schemes and stripping credentials', () => {
    expect(
      normalizeMediaSourceUrl('  https://user:pass@Example.com:8443/watch?v=123#t=5  '),
    ).toBe('https://example.com:8443/watch?v=123#t=5');
    expect(normalizeMediaSourceUrl('http://localhost:3000/audio.mp3')).toBe(
      'http://localhost:3000/audio.mp3',
    );

    expect(normalizeMediaSourceUrl('')).toBeNull();
    expect(normalizeMediaSourceUrl('   ')).toBeNull();
    expect(normalizeMediaSourceUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeMediaSourceUrl('DATA:text/html,<script>alert(1)</script>')).toBeNull();
    expect(normalizeMediaSourceUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeMediaSourceUrl('vbscript:msgbox(1)')).toBeNull();
    expect(normalizeMediaSourceUrl('blob:https://example.com/123')).toBeNull();
    expect(normalizeMediaSourceUrl('/relative/path/video.mp4')).toBeNull();
    expect(normalizeMediaSourceUrl('not a url')).toBeNull();
  });

  it('checks MediaSource and Transcript active predicates accurately', () => {
    const activeMedia: MediaSource = {
      id: 'ms-1',
      workspaceId: 'ws-1',
      title: 'Podcast 1',
      kind: 'pasted-transcript',
      sourceUrl: null,
      localFileName: null,
      onlineMetadata: null,
      localMetadata: null,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T10:00:00.000Z',
      updatedAtIso: '2026-12-04T10:00:00.000Z',
    };
    const archivedMedia: MediaSource = {
      ...activeMedia,
      archive: createArchivedMetadata('2026-12-04T11:00:00.000Z'),
    };
    expect(isMediaSourceActive(activeMedia)).toBe(true);
    expect(isMediaSourceActive(archivedMedia)).toBe(false);

    const activeTranscript: Transcript = {
      id: 'tr-1',
      workspaceId: 'ws-1',
      mediaSourceId: 'ms-1',
      language: 'en',
      format: 'plain',
      origin: 'pasted-text',
      versionNumber: 1,
      parentTranscriptId: null,
      isActiveVersion: true,
      contentHash: 'hash-1',
      segmentCount: 1,
      archive: ACTIVE_ARCHIVE_METADATA,
      createdAtIso: '2026-12-04T10:00:00.000Z',
      updatedAtIso: '2026-12-04T10:00:00.000Z',
    };
    expect(isTranscriptActive(activeTranscript)).toBe(true);
    expect(
      isTranscriptActive({...activeTranscript, isActiveVersion: false}),
    ).toBe(false);
    expect(
      isTranscriptActive({
        ...activeTranscript,
        archive: createArchivedMetadata('2026-12-04T11:00:00.000Z'),
      }),
    ).toBe(false);
  });

  it('enforces UTF-16 scalar boundaries (no surrogate splitting) and segment-backed span invariants', () => {
    // "Go 😀 fast" -> '😀' sits at UTF-16 offsets [3, 5)
    const text = 'Go 😀 fast';
    expect(isValidUtf16ScalarBoundary(text, 0)).toBe(true);
    expect(isValidUtf16ScalarBoundary(text, 3)).toBe(true);
    expect(isValidUtf16ScalarBoundary(text, 4)).toBe(false); // splits surrogate pair!
    expect(isValidUtf16ScalarBoundary(text, 5)).toBe(true);
    expect(isValidUtf16ScalarBoundary(text, text.length)).toBe(true);
    expect(isValidUtf16ScalarBoundary(text, -1)).toBe(false);
    expect(isValidUtf16ScalarBoundary(text, text.length + 1)).toBe(false);

    const segment = {
      id: 'seg-1',
      workspaceId: 'ws-1',
      transcriptId: 'tr-1',
      text,
    };

    // Valid selection covering 'fast' [6, 10)
    expect(
      validateSegmentBackedOccurrenceSpan(
        {
          workspaceId: 'ws-1',
          transcriptId: 'tr-1',
          transcriptSegmentId: 'seg-1',
          startOffset: 6,
          endOffset: 10,
          contextSnippetEn: 'Go 😀 fast today.',
        },
        segment,
        true,
      ),
    ).toEqual({ok: true});

    // Reject surrogate split
    expect(
      validateSegmentBackedOccurrenceSpan(
        {
          workspaceId: 'ws-1',
          transcriptId: 'tr-1',
          transcriptSegmentId: 'seg-1',
          startOffset: 3,
          endOffset: 4,
          contextSnippetEn: text,
        },
        segment,
        true,
      ).ok,
    ).toBe(false);

    // Reject whitespace-only span when required
    expect(
      validateSegmentBackedOccurrenceSpan(
        {
          workspaceId: 'ws-1',
          transcriptId: 'tr-1',
          transcriptSegmentId: 'seg-1',
          startOffset: 2,
          endOffset: 3,
          contextSnippetEn: text,
        },
        segment,
        true,
      ).ok,
    ).toBe(false);

    // Reject contextSnippetEn not containing selected span
    expect(
      validateSegmentBackedOccurrenceSpan(
        {
          workspaceId: 'ws-1',
          transcriptId: 'tr-1',
          transcriptSegmentId: 'seg-1',
          startOffset: 6,
          endOffset: 10,
          contextSnippetEn: 'Completely unrelated snippet',
        },
        segment,
        true,
      ).ok,
    ).toBe(false);

    // Reject workspace/transcript/segment mismatch
    expect(
      validateSegmentBackedOccurrenceSpan(
        {
          workspaceId: 'ws-2',
          transcriptId: 'tr-1',
          transcriptSegmentId: 'seg-1',
          startOffset: 6,
          endOffset: 10,
          contextSnippetEn: text,
        },
        segment,
        true,
      ).ok,
    ).toBe(false);
  });
});
