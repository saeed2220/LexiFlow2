import type {IStorageService} from '../../domain';

/**
 * Placeholder storage service for Phase 1 foundation.
 * Real IndexedDB persistence will be implemented in Phase 2.
 */
export class PlaceholderLocalStorageService implements IStorageService {
  public readonly driverName = 'memory-placeholder';

  public async isAvailable(): Promise<boolean> {
    return false;
  }
}
