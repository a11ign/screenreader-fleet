import type ts from "typescript";

export type Orphan = { file: string; line: number; discarded: string[]; };

export type WithJsDocument = { jsDoc?: ts.JSDoc[]; };
