import type {IAiEnrichmentProvider} from '../../domain';

/**
 * Placeholder AI Gateway adapter for Phase 1 foundation.
 * No AI extraction calls are active in this initialization phase.
 */
export class PlaceholderAiProvider implements IAiEnrichmentProvider {
  public readonly providerId = 'deferred-ai-gateway';

  public isConfigured(): boolean {
    return false;
  }
}
