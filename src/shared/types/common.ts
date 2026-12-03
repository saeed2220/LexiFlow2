export type AsyncUiStatus = 'idle' | 'loading' | 'success' | 'error';

export interface NavItemConfig {
  readonly id: string;
  readonly labelFa: string;
  readonly labelEn: string;
  readonly to: string;
  readonly icon: string;
}
