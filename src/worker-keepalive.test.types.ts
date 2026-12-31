import type { Socket } from "node:net";

export type ServerOnSocket = (socket: Socket) => void;

export type ServerUse = (url: string) => Promise<void>;
