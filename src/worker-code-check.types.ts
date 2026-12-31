export type AssertFleetRunsThisCheckoutOptions = { when?: string; allow?: boolean; read?: (url: string) => Promise<string | null>; bareMetalUrls?: string[]; checkoutRoot?: string; };

export type ResolveExpectedWorkerCodeOptions = { checkoutRoot?: string; };

export type ResolveExpectedWorkerCodeResult = { code: string; source: "clone" | "installed"; sourceDir: string; note: string; };

export type LayerCloneResult = { dir: string; };

export type WithAbsent = { absent: string; };
