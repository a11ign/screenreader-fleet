export type Pins = {
  layers: Record<string, { version: string; path: string; remote: string; }>;
  lab: { tag: string; path: string; remote: string; lays: string[]; };
};

export type World = { root: string; remotes: string; control: string; repo: string; volume: string; env: Record<string, string | undefined>; };

export type Run = { status: number; output: string; };

export type Failed = { status: number; stdout: string; };

export type BadPins = { what: string; says: RegExp; corrupt: (declared: Pins) => Pins; };

export type Release = { world: World; name: string; tag: string; };
