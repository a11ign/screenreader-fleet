export type WithExecPathFunction = () => void;

export type WithPathFunction = () => void;

export type WithNpmExecpathFunction = () => void;

export type AgreeExpected = { command: string; args: string[]; };

type WithCommandArguments = { command: string; args: string[]; };

export type { WithCommandArguments as WithCommandArgs };

export type InDirectoryFunction = (root: string) => void;

export type ResolveNpmScript = () => string;
