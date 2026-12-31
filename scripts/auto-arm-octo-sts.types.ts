export type Policy = { issuer: string; subject_pattern: string; claim_pattern: Record<string, string>; permissions: Record<string, string>; };

export type Claims = { sub: string; job_workflow_ref: string; event_name: string; };
export type Step = { id?: string; uses?: string; with?: Record<string, string>; env?: Record<string, string>; run?: string; };
type Job = { if?: string; permissions?: Record<string, string>; steps: Step[]; concurrency?: { group: string; "cancel-in-progress": boolean; }; };
type Trigger = { types?: string[]; branches?: string[]; } | null;

export type Gated = Job & { if: string; };

export type WorkflowResult = { on: Record<string, Trigger>; jobs: Record<string, Job>; };

export type PullRequestEventOver = { action?: string; draft?: boolean; head?: string; labelName?: string; baseChanged?: boolean; actor?: string; };

export type ReviewEventOver = { state?: string; base?: string; head?: string; draft?: boolean; };

export type WithOn = { on?: unknown; };
