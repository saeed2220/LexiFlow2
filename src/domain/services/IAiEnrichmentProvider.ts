export interface IAiEnrichmentProvider {
  readonly providerId: string;
  isConfigured(): boolean;
}
