/** What a test runs that may lease a worker. */
export type LeaseAttempt = () => Promise<unknown>;

export type { LeaseAttempt as StderrDuringRun };

/** What to do with the VM once the run finishes. */
export type AfterRun = "restore" | "stop" | "pause" | "leave";

export interface VmStatus {
  uuid: string;
  name: string;
  /** utmctl's own vocabulary: "started" | "paused" | "stopped" | "unknown". */
  state: string;
  ip: string;
  port: number;
  healthy: boolean;
  /** True while a capture is in flight -- the worker's own flag. */
  busy: boolean;
}

/** A worker to capture against, and the cleanup that matches how it was obtained. */
export interface WorkerLease {
  worker: string;
  /** How `worker` was chosen, so callers can tailor their own error messages. */
  source: "explicit" | "inventory.yml" | "local-vm" | "default";
  /**
   * The address the GUEST can use to reach THIS host, when capturing via a local VM.
   * Undefined otherwise. Needed because anything the host serves on `localhost` is
   * unreachable from the guest -- `localhost` there means the guest itself.
   */
  hostAddress?: string;
  /** Never throws: a cleanup failure must not mask the run's own result. */
  release: () => Promise<void>;
}

export interface LeaseRequest {
  /** A worker the caller was given explicitly (--worker / A11Y_WORKER), or null. */
  worker: string | null;
  after: AfterRun;
}

/** Several workers, and the cleanup that puts every one of them back as it was found. */
export interface PoolLease {
  workers: string[];
  hostAddress?: string;
  release: () => Promise<void>;
}

export type LeaseWorkerDependencies = { inventory?: () => string[]; findLocalVm?: () => Promise<VmStatus | null>; };

export type ChooseRunnableWorkersResult = { chosen: VmStatus[]; note: string | null; };
