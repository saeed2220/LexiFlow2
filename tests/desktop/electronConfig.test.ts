import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {
  APP_ORIGIN,
  APP_START_URL,
  getCacheControlHeader,
  getMimeType,
  isAppInternalUrl,
  isSafeExternalUrl,
  resolveStaticAssetRequest,
} from '../../electron/security';

const ROOT_DIR = path.resolve(process.cwd());

describe('Electron Desktop Packaging & Security Contracts', () => {
  let tempDistDir: string;

  beforeAll(() => {
    tempDistDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lexiflow2-dist-'));
    fs.mkdirSync(path.join(tempDistDir, 'assets'), {recursive: true});
    fs.writeFileSync(path.join(tempDistDir, 'index.html'), '<!doctype html>');
    fs.writeFileSync(path.join(tempDistDir, 'assets', 'index.js'), 'console.log(1);');
    fs.writeFileSync(path.join(tempDistDir, 'manifest.webmanifest'), '{}');
  });

  afterAll(() => {
    fs.rmSync(tempDistDir, {recursive: true, force: true});
  });

  it('serves root, static assets, and SPA routes strictly inside dist/', () => {
    expect(APP_ORIGIN).toBe('app://lexiflow2');
    expect(APP_START_URL).toBe('app://lexiflow2/');

    const root = resolveStaticAssetRequest(tempDistDir, 'app://lexiflow2/');
    expect(root).toEqual({
      kind: 'file',
      filePath: path.join(tempDistDir, 'index.html'),
      isHtml: true,
    });

    const jsAsset = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/assets/index.js',
    );
    expect(jsAsset).toEqual({
      kind: 'file',
      filePath: path.join(tempDistDir, 'assets', 'index.js'),
      isHtml: false,
    });
    expect(getMimeType(path.join(tempDistDir, 'assets', 'index.js'))).toBe(
      'text/javascript; charset=utf-8',
    );
    expect(getMimeType('manifest.webmanifest')).toBe(
      'application/manifest+json; charset=utf-8',
    );

    const spaRoute = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/library?q=serendipity',
    );
    expect(spaRoute).toEqual({
      kind: 'spa-fallback',
      filePath: path.join(tempDistDir, 'index.html'),
    });

    const missingAsset = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/assets/does-not-exist.js',
    );
    expect(missingAsset.kind).toBe('error');
    if (missingAsset.kind === 'error') {
      expect(missingAsset.status).toBe(404);
    }
  });

  it('blocks path traversal, forbidden origins, malformed encodings, and unsafe external schemes', () => {
    const traversal = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/../../etc/passwd',
    );
    expect(traversal.kind).toBe('error');
    if (traversal.kind === 'error') {
      expect([400, 403]).toContain(traversal.status);
    }

    const encodedTraversal = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/%2e%2e/%2e%2e/secret.txt',
    );
    expect(encodedTraversal.kind).toBe('error');
    if (encodedTraversal.kind === 'error') {
      expect(encodedTraversal.status).toBe(403);
    }

    const backslashPath = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/..\\secret.txt',
    );
    expect(backslashPath.kind).toBe('error');
    if (backslashPath.kind === 'error') {
      expect(backslashPath.status).toBe(400);
    }

    const nullBytePath = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/index.html%00.js',
    );
    expect(nullBytePath.kind).toBe('error');
    if (nullBytePath.kind === 'error') {
      expect(nullBytePath.status).toBe(400);
    }

    const wrongOrigin = resolveStaticAssetRequest(
      tempDistDir,
      'app://evil.example/index.html',
    );
    expect(wrongOrigin).toMatchObject({kind: 'error', status: 403});

    const drivePath = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2/C:/Windows/win.ini',
    );
    expect(drivePath).toMatchObject({kind: 'error', status: 403});

    const portOrigin = resolveStaticAssetRequest(
      tempDistDir,
      'app://lexiflow2:8080/index.html',
    );
    expect(portOrigin).toMatchObject({kind: 'error', status: 403});

    // Symlink escaping distDir must be rejected via realpath check.
    const outsideFile = path.join(os.tmpdir(), `lexiflow2-outside-${process.pid}.txt`);
    const symlinkPath = path.join(tempDistDir, 'escape-link.txt');
    fs.writeFileSync(outsideFile, 'secret');
    try {
      fs.symlinkSync(outsideFile, symlinkPath);
      const symlinkAttempt = resolveStaticAssetRequest(
        tempDistDir,
        'app://lexiflow2/escape-link.txt',
      );
      expect(symlinkAttempt).toMatchObject({kind: 'error', status: 403});
    } finally {
      fs.rmSync(symlinkPath, {force: true});
      fs.rmSync(outsideFile, {force: true});
    }

    expect(
      getCacheControlHeader(tempDistDir, {
        kind: 'file',
        filePath: path.join(tempDistDir, 'index.html'),
        isHtml: true,
      }),
    ).toBe('no-store');
    expect(
      getCacheControlHeader(tempDistDir, {
        kind: 'spa-fallback',
        filePath: path.join(tempDistDir, 'index.html'),
      }),
    ).toBe('no-store');
    expect(
      getCacheControlHeader(tempDistDir, {
        kind: 'file',
        filePath: path.join(tempDistDir, 'assets', 'index.js'),
        isHtml: false,
      }),
    ).toBe('public, max-age=31536000, immutable');
    expect(
      getCacheControlHeader(tempDistDir, {
        kind: 'file',
        filePath: path.join(tempDistDir, 'manifest.webmanifest'),
        isHtml: false,
      }),
    ).toBe('no-cache');

    expect(isAppInternalUrl('app://lexiflow2/dashboard')).toBe(true);
    expect(isAppInternalUrl('app://lexiflow2:8080/dashboard')).toBe(false);
    expect(isAppInternalUrl('http://localhost:3000')).toBe(false);
    expect(isAppInternalUrl('file:///C:/index.html')).toBe(false);

    expect(isSafeExternalUrl('https://example.com/docs')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('app://lexiflow2/')).toBe(false);
  });

  it('enforces hardened Electron main process, NSIS builder config, multi-resolution icon, and SW guard', () => {
    const mainSource = fs.readFileSync(
      path.join(ROOT_DIR, 'electron', 'main.ts'),
      'utf8',
    );
    expect(mainSource).toContain('contextIsolation: true');
    expect(mainSource).toContain('nodeIntegration: false');
    expect(mainSource).toContain('sandbox: true');
    expect(mainSource).toContain('webSecurity: true');
    expect(mainSource).toContain('setWindowOpenHandler');
    expect(mainSource).toContain('will-redirect');
    expect(mainSource).toContain('will-attach-webview');
    expect(mainSource).toContain('requestSingleInstanceLock');
    expect(mainSource).not.toContain('localhost:3000');
    expect(mainSource).not.toContain('preload:');

    const builderYaml = fs.readFileSync(
      path.join(ROOT_DIR, 'electron-builder.yml'),
      'utf8',
    );
    expect(builderYaml).toContain('productName: LexiFlow2');
    expect(builderYaml).toContain('artifactName: LexiFlow2-Setup.exe');
    expect(builderYaml).toContain('deleteAppDataOnUninstall: false');
    expect(builderYaml).toContain('icon: electron/resources/icon.ico');
    expect(builderYaml).toContain('buildResources: electron/resources');

    const iconBuf = fs.readFileSync(
      path.join(ROOT_DIR, 'electron', 'resources', 'icon.ico'),
    );
    // Valid Windows ICO header: reserved=0, type=1, count>=4
    expect(iconBuf.readUInt16LE(0)).toBe(0);
    expect(iconBuf.readUInt16LE(2)).toBe(1);
    expect(iconBuf.readUInt16LE(4)).toBeGreaterThanOrEqual(4);

    const rendererEntry = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'main.tsx'),
      'utf8',
    );
    expect(rendererEntry).toContain("import './styles/fonts.ts';");
    expect(rendererEntry).toContain("window.location.protocol === 'http:'");
    expect(rendererEntry).toContain("window.location.protocol === 'https:'");
    expect(rendererEntry).toContain('registerSW({immediate: true})');

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    expect(indexHtml).not.toContain('family=Vazirmatn');
    expect(indexHtml).not.toContain('family=Inter');
    expect(indexHtml).not.toContain('family=JetBrains+Mono');

    const fontsSource = fs.readFileSync(
      path.join(ROOT_DIR, 'src', 'styles', 'fonts.ts'),
      'utf8',
    );
    expect(fontsSource).toContain("@fontsource/vazirmatn/400.css");
    expect(fontsSource).toContain("@fontsource/vazirmatn/800.css");
    expect(fontsSource).toContain("@fontsource/inter/latin-400.css");
    expect(fontsSource).toContain("@fontsource/inter/latin-700.css");
    expect(fontsSource).toContain("@fontsource/jetbrains-mono/latin-400.css");
    expect(fontsSource).toContain("@fontsource/jetbrains-mono/latin-600.css");

    const workflowYaml = fs.readFileSync(
      path.join(ROOT_DIR, '.github', 'workflows', 'build-windows.yml'),
      'utf8',
    );
    expect(workflowYaml).toContain('runs-on: windows-latest');
    expect(workflowYaml).toContain('contents: read');
    expect(workflowYaml).toContain('bun install --frozen-lockfile');
    expect(workflowYaml).toContain('npm run lint:eslint');
    expect(workflowYaml).toContain('npm run electron:typecheck');
    expect(workflowYaml).toContain('npm test');
    expect(workflowYaml).toContain('npm run desktop:build');
    expect(workflowYaml).toContain('LexiFlow2-Setup.exe.sha256');
    expect(workflowYaml).toContain('0x4D');
    expect(workflowYaml).toContain('0x5A');
    expect(workflowYaml).toContain('if-no-files-found: error');
  });
});
