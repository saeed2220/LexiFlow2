export const APP_ROUTES = {
  ROOT: '/',
  AUTH: '/auth',
  PRIVACY: '/privacy',
  DASHBOARD: '/dashboard',
  IMPORT: '/import',
  QUEUE: '/queue',
  LIBRARY: '/library',
  DECKS: '/decks',
  FLASHCARDS: '/flashcards',
  REVIEW: '/review',
  ANALYTICS: '/analytics',
  SETTINGS: '/settings',
} as const;

export type AppRoutePath = (typeof APP_ROUTES)[keyof typeof APP_ROUTES];
