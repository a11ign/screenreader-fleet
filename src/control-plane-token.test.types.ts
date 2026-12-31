export type Host = { ghInstalled: boolean; requirements?: boolean; };

export type RunStepFourResult = { output: string; sudo: string; };

export type LayCommandsResult = { bin: string; sudoLog: string; };

export type LayFilesOptions = { home: string; control: string; requirements?: boolean; };

export type WithStatusStderr = { status: number; stderr: string; };
