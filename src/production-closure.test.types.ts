export type Manifest = {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean; }>;
};

type Importer = Record<string, { version: string; }>;
type Snapshot = { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; };

export type Lockfile = {
  importers: { ".": { dependencies?: Importer; optionalDependencies?: Importer; devDependencies?: Importer; }; };
  snapshots: Record<string, Snapshot>;
};

export type Resolved = { name: string; version: string; chain: string[]; };
export type Reached = { name: string; chain: string[]; };
export type BuiltFile = { file: string; source: string; };
export type Walk = { snapshots: Map<string, Snapshot>; seen: Set<string>; reached: Reached[]; };
export type Parent = { snapshot: Snapshot; chain: string[]; };
