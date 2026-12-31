/** The shapes `installed-layout.test.ts` reads; its header says which checks it pins. */
export type RecordedCheck = { id: string; ok: boolean; advisory?: boolean; detail: string; fix: string | null; };

export type WithStatusStderr = { status: number; stderr: string; };

export type WithEnvironmentRun<T> = () => Promise<T>;

export type RecordedRun = () => unknown;
