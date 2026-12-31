export type Manifest = { bin: Record<string, string>; files: string[]; };

export type WithFiles = { files: Array<{ path: string; }>; };

export type DirectoryRun<Result> = (directory: string) => Result;
