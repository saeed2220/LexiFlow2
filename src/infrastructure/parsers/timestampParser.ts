import {TranscriptParseError} from '../../application/services/ITranscriptParserService';

const SRT_TIMESTAMP_REGEX = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/;
const VTT_TIMESTAMP_REGEX = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/;

export interface ParsedCueTiming {
  readonly startMs: number;
  readonly endMs: number;
}

function computeTotalMs(
  hoursStr: string | undefined,
  minutesStr: string,
  secondsStr: string,
  millisStr: string,
  lineNumber: number,
  cueOrdinal: number,
  formatLabel: 'SRT' | 'VTT',
): number {
  const hours = hoursStr !== undefined ? Number(hoursStr) : 0;
  const minutes = Number(minutesStr);
  const seconds = Number(secondsStr);
  const millis = Number(millisStr);
  const total = ((hours * 60 + minutes) * 60 + seconds) * 1000 + millis;

  if (!Number.isSafeInteger(total) || total < 0) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `${formatLabel} timestamp at line ${lineNumber} exceeds safe integer bounds.`,
      `زمان‌بندی ${formatLabel} در خط ${lineNumber} خارج از محدوده مجاز است.`,
      {lineNumber, cueOrdinal},
    );
  }

  return total;
}

export function parseSrtTimestamp(
  token: string,
  lineNumber: number,
  cueOrdinal: number,
): number {
  const match = SRT_TIMESTAMP_REGEX.exec(token);
  if (!match) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Invalid SRT timestamp "${token}" at line ${lineNumber}. Expected HH:MM:SS,mmm.`,
      `قالب زمان‌بندی SRT در خط ${lineNumber} معتبر نیست.`,
      {lineNumber, cueOrdinal},
    );
  }
  return computeTotalMs(
    match[1],
    match[2],
    match[3],
    match[4],
    lineNumber,
    cueOrdinal,
    'SRT',
  );
}

export function parseVttTimestamp(
  token: string,
  lineNumber: number,
  cueOrdinal: number,
): number {
  const match = VTT_TIMESTAMP_REGEX.exec(token);
  if (!match) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Invalid WebVTT timestamp "${token}" at line ${lineNumber}. Expected [HH:]MM:SS.mmm.`,
      `قالب زمان‌بندی WebVTT در خط ${lineNumber} معتبر نیست.`,
      {lineNumber, cueOrdinal},
    );
  }
  return computeTotalMs(
    match[1],
    match[2],
    match[3],
    match[4],
    lineNumber,
    cueOrdinal,
    'VTT',
  );
}

export function parseSrtTimingLine(
  line: string,
  lineNumber: number,
  cueOrdinal: number,
): ParsedCueTiming {
  const arrowIdx = line.indexOf('-->');
  if (arrowIdx === -1) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Missing "-->" separator in SRT timing line ${lineNumber}.`,
      `جداکننده زمانی "-->" در خط ${lineNumber} یافت نشد.`,
      {lineNumber, cueOrdinal},
    );
  }

  const startToken = line.slice(0, arrowIdx).trim();
  const afterArrow = line.slice(arrowIdx + 3).trimStart();
  if (startToken.length === 0 || afterArrow.length === 0) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Incomplete SRT timing line at line ${lineNumber}.`,
      `خط زمان‌بندی SRT در خط ${lineNumber} ناقص است.`,
      {lineNumber, cueOrdinal},
    );
  }

  const trailerMatch = /^(\S+)(.*)$/.exec(afterArrow);
  const endToken = trailerMatch ? trailerMatch[1] : '';
  const trailer = trailerMatch ? trailerMatch[2] : '';

  // Reject junk glued directly onto the end timestamp without whitespace.
  if (trailer.length > 0 && !/^[ \t]/.test(trailer)) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Malformed SRT end timestamp trailer at line ${lineNumber}.`,
      `زمان پایان در خط ${lineNumber} نامعتبر است.`,
      {lineNumber, cueOrdinal},
    );
  }

  const startMs = parseSrtTimestamp(startToken, lineNumber, cueOrdinal);
  const endMs = parseSrtTimestamp(endToken, lineNumber, cueOrdinal);

  if (endMs <= startMs) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_RANGE',
      `SRT cue ${cueOrdinal} at line ${lineNumber} has non-positive duration (${startMs}..${endMs}).`,
      `مدت‌زمان زیرنویس در خط ${lineNumber} باید بزرگ‌تر از صفر باشد.`,
      {lineNumber, cueOrdinal},
    );
  }

  return {startMs, endMs};
}

export function parseVttTimingLine(
  line: string,
  lineNumber: number,
  cueOrdinal: number,
): ParsedCueTiming {
  const arrowIdx = line.indexOf('-->');
  if (arrowIdx === -1) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Missing "-->" separator in WebVTT timing line ${lineNumber}.`,
      `جداکننده زمانی "-->" در خط ${lineNumber} یافت نشد.`,
      {lineNumber, cueOrdinal},
    );
  }

  const startToken = line.slice(0, arrowIdx).trim();
  const afterArrow = line.slice(arrowIdx + 3).trimStart();
  if (startToken.length === 0 || afterArrow.length === 0) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Incomplete WebVTT timing line at line ${lineNumber}.`,
      `خط زمان‌بندی WebVTT در خط ${lineNumber} ناقص است.`,
      {lineNumber, cueOrdinal},
    );
  }

  const settingsMatch = /^(\S+)(.*)$/.exec(afterArrow);
  const endToken = settingsMatch ? settingsMatch[1] : '';
  const settingsTrailer = settingsMatch ? settingsMatch[2] : '';
  if (settingsTrailer.length > 0 && !/^[ \t]/.test(settingsTrailer)) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_SYNTAX',
      `Malformed WebVTT cue settings trailer at line ${lineNumber}.`,
      `تنظیمات زمان پایان WebVTT در خط ${lineNumber} معتبر نیست.`,
      {lineNumber, cueOrdinal},
    );
  }

  const startMs = parseVttTimestamp(startToken, lineNumber, cueOrdinal);
  const endMs = parseVttTimestamp(endToken, lineNumber, cueOrdinal);

  if (endMs <= startMs) {
    throw new TranscriptParseError(
      'INVALID_TIMESTAMP_RANGE',
      `WebVTT cue ${cueOrdinal} at line ${lineNumber} has non-positive duration (${startMs}..${endMs}).`,
      `مدت‌زمان زیرنویس در خط ${lineNumber} باید بزرگ‌تر از صفر باشد.`,
      {lineNumber, cueOrdinal},
    );
  }

  return {startMs, endMs};
}
