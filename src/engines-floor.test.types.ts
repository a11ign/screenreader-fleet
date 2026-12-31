export type Manifest = { engines: { node: string; }; dependencies?: Record<string, string>; peerDependencies?: Record<string, string>; };
type Importer = Record<string, { version: string; }>;

export type Lockfile = {
  importers: { ".": { dependencies: Importer; devDependencies?: Importer; }; };
  packages: Record<string, { engines?: { node: string; }; }>;
};

export type EngineFloorViolationsOptions = { manifest: Manifest; lockfile: Lockfile; };
