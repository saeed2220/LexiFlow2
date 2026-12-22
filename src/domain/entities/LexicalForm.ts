export type LexicalLanguage = 'en' | 'fa';

export interface LexicalForm {
  readonly id: string;
  readonly writtenForm: string;
  readonly normalizedForm: string;
  readonly language: 'en';
  readonly ipa: string | null;
  readonly createdAtIso: string;
}

export interface PreparedLexicalForm {
  readonly writtenForm: string;
  readonly normalizedForm: string;
  readonly language: string;
}

/**
 * Deterministically normalizes lexical forms according to language rules.
 * Trims outer whitespace and collapses repeated internal whitespace without
 * mutating the original written form or applying English lowercasing rules
 * indiscriminately to non-English languages.
 */
export function normalizeLexicalForm(
  writtenForm: string,
  language: string = 'en',
): string {
  const collapsed = writtenForm.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (collapsed.length === 0) {
    return '';
  }

  const normalizedLang = language.trim().toLowerCase();
  if (normalizedLang === 'en' || normalizedLang.startsWith('en-')) {
    return collapsed.toLocaleLowerCase('en-US');
  }

  if (normalizedLang === 'fa' || normalizedLang.startsWith('fa-')) {
    return collapsed
      .replace(/\u064A/g, '\u06CC')
      .replace(/\u0643/g, '\u06A9')
      .replace(/ *\u200C */g, '\u200C');
  }

  return collapsed;
}

export function prepareLexicalForm(
  writtenForm: string,
  language: string = 'en',
): PreparedLexicalForm {
  const preservedWrittenForm = writtenForm.trim();
  const normalizedForm = normalizeLexicalForm(preservedWrittenForm, language);
  if (normalizedForm.length === 0) {
    throw new Error('Lexical form cannot be empty');
  }
  return {
    writtenForm: preservedWrittenForm,
    normalizedForm,
    language: language.trim() || 'en',
  };
}
