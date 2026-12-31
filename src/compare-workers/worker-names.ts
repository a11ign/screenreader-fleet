export const MS_PER_S = 1000;

/** The last part of the host name in a `worker` URL, which is what the tables call it. */
export const shortName = (worker: string) => String(new URL(worker).hostname.split(".").pop());
