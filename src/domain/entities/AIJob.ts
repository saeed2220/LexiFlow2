export type AIJobType = 'extract-vocabulary' | 'enrich-item';
export type AIJobStatus = 'queued' | 'processing' | 'completed' | 'failed';

export interface AIJob {
  readonly id: string;
  readonly workspaceId: string;
  readonly transcriptId: string;
  readonly jobType: AIJobType;
  readonly status: AIJobStatus;
  readonly errorCode: string | null;
  readonly createdAtIso: string;
  readonly completedAtIso: string | null;
}

export interface AIConsentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly userId: string | null;
  readonly textProcessingConsented: boolean;
  readonly policyVersion: string;
  readonly consentedAtIso: string | null;
}
