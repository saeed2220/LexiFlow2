import {describe, expect, it} from 'vitest';
import {normalizeLexicalForm, prepareLexicalForm} from '../../src/domain';

describe('Lexical Normalization Helpers', () => {
  it('handles empty and whitespace-only inputs safely', () => {
    expect(normalizeLexicalForm('', 'en')).toBe('');
    expect(normalizeLexicalForm('   \t\n  ', 'en')).toBe('');
    expect(normalizeLexicalForm('   ', 'fa')).toBe('');
    expect(() => prepareLexicalForm('', 'en')).toThrow();
    expect(() => prepareLexicalForm('   \n\t  ', 'en')).toThrow();
  });

  it('trims outer whitespace, collapses repeated spaces, and normalizes English case deterministically', () => {
    const first = prepareLexicalForm('  Break   Through  ', 'en');
    const second = prepareLexicalForm('  Break   Through  ', 'en');

    expect(first).toEqual(second);
    expect(first.writtenForm).toBe('Break   Through');
    expect(first.normalizedForm).toBe('break through');
    expect(normalizeLexicalForm("  DON'T   Give   Up ", 'en-US')).toBe(
      "don't give up",
    );
  });

  it('applies language-specific normalization instead of forcing English lowercasing on all languages', () => {
    expect(normalizeLexicalForm('  كتاب   خوب  ', 'fa')).toBe('کتاب خوب');
    expect(normalizeLexicalForm('  مي\u200C خواهم  ', 'fa-IR')).toBe('می\u200Cخواهم');

    // Non-English/non-Persian languages must preserve original casing instead of English lowercasing.
    expect(prepareLexicalForm('  İstanbul  ', 'tr')).toEqual({
      writtenForm: 'İstanbul',
      normalizedForm: 'İstanbul',
      language: 'tr',
    });
    expect(normalizeLexicalForm('  NASA   API  ', 'de')).toBe('NASA API');
  });
});
