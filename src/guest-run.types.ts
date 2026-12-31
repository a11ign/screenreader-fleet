export type ScheduleCommandOptions = { scriptPath: string; taskName?: string; };

/** What one invocation asked for. */
export type GuestRun = { vmName: string; scriptFile: string; timeoutS: number; };

/** A wrapped script and where it is to go. */
export type Delivery = { vmName: string; name: string; wrapped: string; guestScript: string; };
