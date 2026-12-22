import type {TranscriptParseWarning} from '../../application/services/ITranscriptParserService';

export type CueMarkupFormat = 'srt' | 'vtt';

export interface NormalizedCueContent {
  readonly speaker: string | null;
  readonly text: string;
  readonly isEmpty: boolean;
  readonly warnings: readonly TranscriptParseWarning[];
}

const ENTITY_MAP: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '\u200E',
  rlm: '\u200F',
};

const SINGLE_PASS_ENTITY_REGEX =
  /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos|nbsp|lrm|rlm);/g;

// Explicit ASS override command allowlist inside `{...}` blocks for SRT cues.
const ALLOWED_ASS_COMMAND_BODY_REGEX =
  /^(?:an[1-9]|a[1-7]|pos\([^)]*\)|move\([^)]*\)|org\([^)]*\)|fad\([^)]*\)|fade\([^)]*\)|i?clip\([^)]*\)|[biu][01]?|s[01]?|fe\d+|fn[^\\}]*|fs\d+(?:\.\d+)?|fsc[xy]\d+(?:\.\d+)?|fsp-?\d+(?:\.\d+)?|fr[xyz]?-?\d+(?:\.\d+)?|fa[xy]-?\d+(?:\.\d+)?|(?:[xy]?bord|[xy]?shad)\d*(?:\.\d+)?|be\d+|blur\d+(?:\.\d+)?|(?:[1-4]?c|[1-4]?a|alpha)&H[0-9A-Fa-f]+&?|r[^\\}]*|k[fo]?\d+|K\d+|t\([^)]*\)|q[0-3]|p\d+|pbo-?\d+)$/;

const VALID_VTT_INLINE_TIMESTAMP_TAG_BODY =
  /^(?:(\d{2,}):)?[0-5]\d:[0-5]\d\.\d{3}$/;

const SUPPORTED_SRT_TAG_REGEX =
  /^\/?(?:i|b|u|s|font(?:\s+[^>]*)?)$/i;

const SUPPORTED_VTT_TAG_REGEX =
  /^\/?(?:i|b|u|c(?:\.[^>\s]+)*|lang(?:\s+[^>]*)?|ruby|rt)$/i;

const VTT_VOICE_OPEN_REGEX =
  /^v(?:\.[^>\s]+)*(?:[ \t]+(.*))?$/i;

const VTT_VOICE_CLOSE_REGEX = /^\/v$/i;

const TAG_TOKEN_REGEX = /<([^>\n]+)>/g;

/**
 * Decodes HTML/WebVTT named and numeric character references in a single
 * non-recursive pass so `&amp;lt;` decodes once to `&lt;`.
 */
export function decodeCharacterReferencesOnce(input: string): string {
  return input.replace(
    SINGLE_PASS_ENTITY_REGEX,
    (fullMatch, entity: string): string => {
      if (entity[0] === '#') {
        const isHex = entity[1] === 'x' || entity[1] === 'X';
        const codePoint = Number.parseInt(
          isHex ? entity.slice(2) : entity.slice(1),
          isHex ? 16 : 10,
        );
        if (
          Number.isInteger(codePoint) &&
          codePoint >= 1 &&
          codePoint <= 0x10ffff &&
          !(codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          return String.fromCodePoint(codePoint);
        }
        return fullMatch;
      }

      return ENTITY_MAP[entity] ?? fullMatch;
    },
  );
}

function isAllowlistedAssOverrideBlock(innerContent: string): boolean {
  if (!innerContent.startsWith('\\')) {
    return false;
  }
  const commands = innerContent.slice(1).split('\\');
  return (
    commands.length > 0 &&
    commands.every((cmd) => ALLOWED_ASS_COMMAND_BODY_REGEX.test(cmd))
  );
}

function stripSrtAssOverrides(
  text: string,
  state: {hadMarkupStripped: boolean},
): string {
  return text.replace(/\{([^}\n]*)\}/g, (fullMatch, inner: string) => {
    if (isAllowlistedAssOverrideBlock(inner)) {
      state.hadMarkupStripped = true;
      return '';
    }
    return fullMatch;
  });
}

function stripNonVoiceCueTags(
  text: string,
  format: CueMarkupFormat,
  state: {
    hadMarkupStripped: boolean;
    hadInlineTimestampStripped: boolean;
    hadUnrecognizedTag: boolean;
  },
): string {
  // Splice token-by-token so only horizontal space pairs created around removed
  // inline timestamp tags collapse cleanly without disturbing other spacing.
  let out = '';
  let lastIndex = 0;

  TAG_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_TOKEN_REGEX.exec(text)) !== null) {
    const tokenStart = match.index;
    const tokenEnd = tokenStart + match[0].length;
    const body = match[1];

    out += text.slice(lastIndex, tokenStart);
    lastIndex = tokenEnd;

    if (format === 'vtt' && VALID_VTT_INLINE_TIMESTAMP_TAG_BODY.test(body)) {
      state.hadInlineTimestampStripped = true;
      const prevChar = out.length > 0 ? out[out.length - 1] : '';
      const nextChar = tokenEnd < text.length ? text[tokenEnd] : '';
      if (
        (prevChar === ' ' || prevChar === '\t') &&
        (nextChar === ' ' || nextChar === '\t')
      ) {
        // Consume one trailing space at the splice boundary to avoid double spaces.
        lastIndex += 1;
      }
      continue;
    }

    const isSupportedTag =
      format === 'srt'
        ? SUPPORTED_SRT_TAG_REGEX.test(body)
        : SUPPORTED_VTT_TAG_REGEX.test(body);

    if (isSupportedTag) {
      state.hadMarkupStripped = true;
      continue;
    }

    if (/^[a-zA-Z/]/.test(body)) {
      state.hadUnrecognizedTag = true;
    }
    out += match[0];
  }

  out += text.slice(lastIndex);
  return out;
}

interface VoiceSegmentPiece {
  readonly kind: 'unattributed' | 'voice';
  readonly rawSpeaker: string | null;
  readonly rawBody: string;
}

function extractVttVoicePieces(text: string): VoiceSegmentPiece[] {
  const pieces: VoiceSegmentPiece[] = [];
  let activeSpeaker: string | null = null;
  let inVoiceSpan = false;
  let buffer = '';
  let lastIndex = 0;

  const flushPiece = (): void => {
    if (buffer.length > 0 || inVoiceSpan) {
      pieces.push({
        kind: inVoiceSpan ? 'voice' : 'unattributed',
        rawSpeaker: activeSpeaker,
        rawBody: buffer,
      });
    }
    buffer = '';
  };

  TAG_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_TOKEN_REGEX.exec(text)) !== null) {
    const body = match[1];
    const voiceOpen = VTT_VOICE_OPEN_REGEX.exec(body);
    const isVoiceClose = VTT_VOICE_CLOSE_REGEX.test(body);

    if (!voiceOpen && !isVoiceClose) {
      continue;
    }

    buffer += text.slice(lastIndex, match.index);
    lastIndex = match.index + match[0].length;

    if (voiceOpen) {
      flushPiece();
      inVoiceSpan = true;
      activeSpeaker = voiceOpen[1] ?? '';
    } else if (isVoiceClose) {
      if (inVoiceSpan) {
        flushPiece();
        inVoiceSpan = false;
        activeSpeaker = null;
      }
      // Stray </v> without open tag is dropped as cue markup.
    }
  }

  buffer += text.slice(lastIndex);
  flushPiece();

  return pieces;
}

export function normalizeCuePayload(
  rawLines: readonly string[],
  format: CueMarkupFormat,
  lineNumber: number,
  cueOrdinal: number,
): NormalizedCueContent {
  const state = {
    hadMarkupStripped: false,
    hadInlineTimestampStripped: false,
    hadUnrecognizedTag: false,
    hadMultiSpeakerFlattened: false,
  };

  let working = rawLines.join('\n');

  if (format === 'srt') {
    working = stripSrtAssOverrides(working, state);
  }

  let extractedSpeaker: string | null = null;
  let finalPlainText: string;

  if (format === 'vtt') {
    const rawPieces = extractVttVoicePieces(working);
    const voicePieces = rawPieces.filter((p) => p.kind === 'voice');

    if (voicePieces.length === 0) {
      const stripped = stripNonVoiceCueTags(working, 'vtt', state);
      finalPlainText = decodeCharacterReferencesOnce(stripped).trim();
    } else {
      const cleanedPieces = rawPieces
        .map((piece) => {
          const strippedBody = stripNonVoiceCueTags(piece.rawBody, 'vtt', state);
          const decodedBody = decodeCharacterReferencesOnce(strippedBody).trim();
          const decodedSpeaker =
            piece.rawSpeaker !== null
              ? decodeCharacterReferencesOnce(piece.rawSpeaker).trim()
              : null;
          return {
            kind: piece.kind,
            speaker:
              decodedSpeaker !== null && decodedSpeaker.length > 0
                ? decodedSpeaker
                : null,
            text: decodedBody,
          };
        })
        .filter((piece) => piece.text.length > 0);

      if (cleanedPieces.length === 0) {
        finalPlainText = '';
      } else if (
        cleanedPieces.length === 1 &&
        cleanedPieces[0].kind === 'voice'
      ) {
        extractedSpeaker = cleanedPieces[0].speaker;
        finalPlainText = cleanedPieces[0].text;
      } else {
        // Multiple speakers or mixed attributed + unattributed text: flatten inline cleanly.
        const hasMultipleVoiceSpans =
          cleanedPieces.filter((p) => p.kind === 'voice').length > 1 ||
          cleanedPieces.some((p) => p.kind === 'unattributed');

        if (hasMultipleVoiceSpans) {
          state.hadMultiSpeakerFlattened = true;
        }
        extractedSpeaker = null;
        finalPlainText = cleanedPieces
          .map((p) =>
            p.kind === 'voice' && p.speaker !== null
              ? `${p.speaker}: ${p.text}`
              : p.text,
          )
          .join('\n')
          .trim();
      }
    }
  } else {
    const stripped = stripNonVoiceCueTags(working, 'srt', state);
    finalPlainText = decodeCharacterReferencesOnce(stripped).trim();
  }

  const warnings: TranscriptParseWarning[] = [];
  if (state.hadMarkupStripped) {
    warnings.push({
      code: 'INLINE_MARKUP_STRIPPED',
      lineNumber,
      cueOrdinal,
      message: `Stripped inline ${format.toUpperCase()} cue formatting markup.`,
    });
  }
  if (state.hadInlineTimestampStripped) {
    warnings.push({
      code: 'INLINE_TIMESTAMP_STRIPPED',
      lineNumber,
      cueOrdinal,
      message: 'Stripped inline WebVTT cue timestamp tag.',
    });
  }
  if (state.hadMultiSpeakerFlattened) {
    warnings.push({
      code: 'MULTIPLE_SPEAKERS_IN_CUE_FLATTENED',
      lineNumber,
      cueOrdinal,
      message:
        'Flattened multiple voice spans inside one cue into plain-text speaker prefixes.',
    });
  }
  if (state.hadUnrecognizedTag) {
    warnings.push({
      code: 'UNRECOGNIZED_CUE_TAG_PRESERVED',
      lineNumber,
      cueOrdinal,
      message:
        'Preserved unrecognized cue tag markup literally as plain text.',
    });
  }

  return {
    speaker: extractedSpeaker,
    text: finalPlainText,
    isEmpty: finalPlainText.trim().length === 0,
    warnings,
  };
}
