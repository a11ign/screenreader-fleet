export type ProtocolVerdictOptions = {
  local: number | string | null; served: { worker: string; protocol: number | string | null; }[];
  allowed: boolean; source?: string;
};

export type ProtocolVerdictResult = { refuse: boolean; message: string; };

export type ServedProtocolsResult = { worker: string; protocol: number | string | null; };
