export type Host = { role: "control" | "lab" | "both"; prefix?: "" | "record-prefix"; hasCorepack?: boolean; };

export type Run = { status: number | null; stderr: string; elevated: string[]; corepackRuns: string[]; };

export type LayCommandsOptions = { hasCorepack: boolean; };
