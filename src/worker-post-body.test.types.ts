import type { IncomingHttpHeaders } from "node:http";

export interface Received {
  method: string | undefined; headers: IncomingHttpHeaders; body: string;
}

export type WorkerUse = (url: string, received: Received[]) => Promise<void>;

export type Answer = [status: number, ok: boolean];
