import type { OperationArtifactRef } from "./operation-artifact.ts";
export interface AutomaticRetryEligibility {
  version: 1;
  eligible: true;
  operationId: string;
  executionId: string;
  definitionId: string;
}
/** Explicit operation identity prevents duplicate dispatch, never authorizes work or caches results. */
export interface OperationReference {
  artifact?: OperationArtifactRef;
  operationId: string;
  executionId: string;
  state: "admitting" | "running" | "settled" | "not-started" | "uncertain";
  cwd: string;
  workspaceId: string | null;
  startedAt: string;
  updatedAt: string;
  runtime?: {
    /** Qualified optional owner evidence, never accepted from a caller's retry argument. */
    automaticRetryEligibility?: AutomaticRetryEligibility;
    control?: "failed";
    work?: "succeeded" | "failed" | "unknown";
    final?: { state: string; sessionId?: string; messageId?: string; leafId?: string; sha256?: string };
    cleanup?: { state: string; receiptPath?: string; executionId?: string };
  };
}
export interface OperationRequest {
  operationId: string;
  requestDigest: string;
  executionId: string;
  cwd: string;
  workspaceId: string | null;
}
export interface OperationClaim {
  operation: OperationReference;
  reused: boolean;
  /** Only the elected caller receives these methods. Neither grants execution authority. */
  started?(cwd: string, workspaceId: string | null): Promise<void>;
  finish?(state: "settled" | "not-started" | "uncertain", runtime?: OperationReference["runtime"]): Promise<void>;
}
export interface OperationAccess {
  claim(request: OperationRequest, signal?: AbortSignal): Promise<OperationClaim>;
  read(operationId: string): Promise<OperationReference | null>;
  close(): void;
}
export function validOperationId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,159}$/.test(value);
}
/** A job that the package Director started in the background. Nobody sits in front of it to answer a question. */
export function directorOperation(id: unknown): boolean {
  return typeof id === "string" && id.startsWith("director:");
}
