/**
 * WHERE THE `environment` LIVES: GitHub refuses `environment:` on a job that calls a reusable workflow, so `npm-publish` (limited to `main`, and
 * the one the npm trusted-publisher entry names) is on the publishing job of the CALLED file, in a11ign/toolchain, and is read by that repository's
 * own test. THE CALLER HOLDS `id-token: write` AND `attestations: write` (A11-546), because a called workflow can keep or reduce a permission and never gain one: the tests above pin both.
 */

export type Step = { uses?: string; run?: string; with?: Record<string, unknown>; };

export type Job = {
  uses?: string;
  with?: Record<string, unknown>;
  permissions?: Record<string, string>;
  environment?: string;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean; };
  steps?: Step[];
};

export type Workflow = { on?: Record<string, { branches?: string[]; }>; jobs?: Record<string, Job>; };

export type Properties = { name: string; holds: (workflow: Workflow, text: string) => boolean; };

export type MutatedEdit = (workflow: Workflow) => void;

export type Mutations = { breaks: string; edit: (workflow: Workflow) => void; };
