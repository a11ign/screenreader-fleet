export type Baseline = { files: string[]; exceptions: { path: string; why: string; }[]; };

export type WithBaselineCopyEdit = (baseline: Baseline) => Baseline;

export type WithBaselineCopyCheck = (copyRoot: string) => void;
