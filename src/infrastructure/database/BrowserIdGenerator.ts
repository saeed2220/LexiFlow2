import type {IIdGenerator} from '../../application';

function formatUuidV4FromBytes(bytes: Uint8Array): string {
  const copy = new Uint8Array(bytes);
  copy[6] = (copy[6] & 0x0f) | 0x40;
  copy[8] = (copy[8] & 0x3f) | 0x80;

  const hex = Array.from(copy, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

/**
 * Infrastructure IIdGenerator backed by Web Crypto (`crypto.randomUUID`),
 * with a `crypto.getRandomValues` RFC4122 v4 fallback.
 */
export class BrowserIdGenerator implements IIdGenerator {
  private fallbackSequence = 0;

  public nextId(): string {
    const cryptoApi =
      typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;

    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
      return cryptoApi.randomUUID();
    }

    if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      cryptoApi.getRandomValues(bytes);
      return formatUuidV4FromBytes(bytes);
    }

    this.fallbackSequence += 1;
    const timestamp = Date.now().toString(36);
    const randomPart = Math.floor(Math.random() * 1e9)
      .toString(36)
      .padStart(6, '0');
    return `id-${timestamp}-${this.fallbackSequence.toString(36)}-${randomPart}`;
  }
}
