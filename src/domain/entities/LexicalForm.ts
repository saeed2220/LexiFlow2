export interface LexicalForm {
  readonly id: string;
  readonly writtenForm: string;
  readonly normalizedForm: string;
  readonly language: 'en';
  readonly ipa: string | null;
  readonly createdAtIso: string;
}
