export type GuestPathsResult = { guestRun: string; script: string; };

/** One row of `utmctl list`. */
export type WorkerVm = { uuid: string; state: string; name: string; };
