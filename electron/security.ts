import fs from 'node:fs';
import path from 'node:path';

export const APP_PROTOCOL = 'app';
export const APP_HOST = 'lexiflow2';
export const APP_ORIGIN = `${APP_PROTOCOL}://${APP_HOST}`;
export const APP_START_URL = `${APP_ORIGIN}/`;

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

export function isAppInternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === `${APP_PROTOCOL}:` &&
      parsed.hostname === APP_HOST &&
      parsed.port === ''
    );
  } catch {
    return false;
  }
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export type StaticAssetResolution =
  | {readonly kind: 'file'; readonly filePath: string; readonly isHtml: boolean}
  | {readonly kind: 'spa-fallback'; readonly filePath: string}
  | {readonly kind: 'error'; readonly status: 400 | 403 | 404; readonly message: string};

function isExistingRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isWithinDirectory(baseDir: string, candidate: string): boolean {
  return candidate === baseDir || candidate.startsWith(baseDir + path.sep);
}

function isRealPathWithinBase(baseDir: string, candidate: string): boolean {
  try {
    const realBase = fs.realpathSync(baseDir);
    const realCandidate = fs.realpathSync(candidate);
    return isWithinDirectory(realBase, realCandidate);
  } catch {
    return false;
  }
}

export function getCacheControlHeader(
  distDir: string,
  resolution: Exclude<StaticAssetResolution, {readonly kind: 'error'}>,
): string {
  if (resolution.kind === 'spa-fallback' || resolution.isHtml) {
    return 'no-store';
  }
  const assetsDir = path.join(path.resolve(distDir), 'assets');
  const resolved = path.resolve(resolution.filePath);
  if (resolved.startsWith(assetsDir + path.sep)) {
    // Only Vite content-hashed files under dist/assets/ are safe to mark immutable.
    return 'public, max-age=31536000, immutable';
  }
  return 'no-cache';
}

/**
 * Resolves an `app://lexiflow2/...` request strictly inside `distDir`.
 * Rejects malformed URLs, drive-letter paths, symlink escapes, and path-traversal
 * attempts; falls back to `distDir/index.html` only for extensionless SPA routes.
 */
export function resolveStaticAssetRequest(
  distDir: string,
  requestUrl: string,
  isFile?: (candidate: string) => boolean,
): StaticAssetResolution {
  const fileExists = isFile ?? isExistingRegularFile;
  const checkRealPath = isFile === undefined;

  // Check raw and percent-decoded path before WHATWG URL normalization collapses `/../` or `%2e%2e`.
  const rawWithoutScheme = requestUrl.replace(
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]*/,
    '',
  );
  const rawPathOnly = rawWithoutScheme.split(/[?#]/, 1)[0] ?? '';
  let rawDecodedPath: string;
  try {
    rawDecodedPath = decodeURIComponent(rawPathOnly);
  } catch {
    return {kind: 'error', status: 400, message: 'Malformed path encoding'};
  }
  if (rawDecodedPath.includes('\0') || rawDecodedPath.includes('\\')) {
    return {kind: 'error', status: 400, message: 'Invalid path characters'};
  }
  if (rawDecodedPath.split('/').some((segment) => segment === '..')) {
    return {kind: 'error', status: 403, message: 'Path traversal blocked'};
  }

  let parsed: URL;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return {kind: 'error', status: 400, message: 'Invalid request URL'};
  }

  if (
    parsed.protocol !== `${APP_PROTOCOL}:` ||
    parsed.hostname !== APP_HOST ||
    parsed.port !== ''
  ) {
    return {kind: 'error', status: 403, message: 'Forbidden origin'};
  }

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return {kind: 'error', status: 400, message: 'Malformed path encoding'};
  }

  if (decodedPath.includes('\0') || decodedPath.includes('\\')) {
    return {kind: 'error', status: 400, message: 'Invalid path characters'};
  }

  const baseDir = path.resolve(distDir);
  const indexHtmlPath = path.join(baseDir, 'index.html');
  const trimmedLeading = decodedPath.replace(/^\/+/, '');

  if (/^[a-zA-Z]:/.test(trimmedLeading)) {
    return {kind: 'error', status: 403, message: 'Drive path blocked'};
  }

  if (trimmedLeading.length === 0) {
    if (fileExists(indexHtmlPath) && (!checkRealPath || isRealPathWithinBase(baseDir, indexHtmlPath))) {
      return {kind: 'file', filePath: indexHtmlPath, isHtml: true};
    }
    return {kind: 'error', status: 404, message: 'Missing index.html'};
  }

  const segments = trimmedLeading.split('/');
  if (segments.some((segment) => segment === '..')) {
    return {kind: 'error', status: 403, message: 'Path traversal blocked'};
  }

  const resolvedPath = path.resolve(baseDir, trimmedLeading);
  if (!isWithinDirectory(baseDir, resolvedPath)) {
    return {kind: 'error', status: 403, message: 'Path escapes dist directory'};
  }

  if (fileExists(resolvedPath)) {
    if (checkRealPath && !isRealPathWithinBase(baseDir, resolvedPath)) {
      return {kind: 'error', status: 403, message: 'Symlink escapes dist directory'};
    }
    return {
      kind: 'file',
      filePath: resolvedPath,
      isHtml: path.extname(resolvedPath).toLowerCase() === '.html',
    };
  }

  const lastSegment = segments[segments.length - 1] ?? '';
  const looksLikeStaticAsset = lastSegment.includes('.') && !lastSegment.endsWith('.');
  if (looksLikeStaticAsset) {
    return {kind: 'error', status: 404, message: 'Asset not found'};
  }

  if (fileExists(indexHtmlPath) && (!checkRealPath || isRealPathWithinBase(baseDir, indexHtmlPath))) {
    return {kind: 'spa-fallback', filePath: indexHtmlPath};
  }

  return {kind: 'error', status: 404, message: 'Missing index.html'};
}
