export type Step = { uses?: string; run?: string; if?: string; with?: Record<string, string>; };

export type Job = { if?: string; environment?: unknown; permissions?: Record<string, string>; steps?: Step[]; };

export type Workflow = {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, Job>;
};

export type Properties = { name: string; holds: (workflow: Workflow) => boolean; };

export type MutateEdit = (workflow: Workflow) => void;

export type RunGuardStepOptions = { version: string; latest: string; registryIntegrity: string; };
