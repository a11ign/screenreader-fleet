export type ControlPlaneIsolationOptions = { hasNodeModules: boolean; hasFleetKey: boolean; packages?: number; isWorkspace?: boolean; };

export type ControlPlaneIsolationResult = { violated: boolean; why: string; };
