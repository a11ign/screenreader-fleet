export type Node = { major: number; corepack: boolean; };

export type Host = { node?: Node; role?: "control" | "lab" | "both"; nodeIn?: "bin" | "ahead" | "behind"; };

export type Run = { status: number | null; output: string; apt: string; major: string; corepack: boolean; };

export type Layout = { path: string[]; aptLog: string; };

export type LayAptOptions = { bin: string; root: string; aptLog: string; };
