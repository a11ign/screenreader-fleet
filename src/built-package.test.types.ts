export type Manifest = {
  exports: Record<string, unknown>;
  bin: Record<string, string>;
  files: string[];
};

export type ExportsAndBinsResult = { exports: Record<string, string>; };

export type Entry = { types: string; default: string; };
