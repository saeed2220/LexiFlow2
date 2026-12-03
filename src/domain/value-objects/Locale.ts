export type UiLocale = 'fa' | 'en';
export type TextDirection = 'rtl' | 'ltr';

export interface LocaleConfig {
  readonly uiLocale: UiLocale;
  readonly direction: TextDirection;
  readonly contentLocale: 'en';
  readonly contentDirection: 'ltr';
}

export const DEFAULT_LOCALE_CONFIG: LocaleConfig = {
  uiLocale: 'fa',
  direction: 'rtl',
  contentLocale: 'en',
  contentDirection: 'ltr',
};
