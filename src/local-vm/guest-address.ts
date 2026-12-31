/** Which address this host and a worker can reach each other on. */
import { hostAddressForWorker } from "../host-address.ts";
import type { WorkerLease } from "../local-vm.types.ts";

/**
 * Rewrite a base URL the GUEST has to fetch so it points at this host rather than at
 * `localhost`, which from inside the guest means the guest.
 *
 * This is the trap in dataset capture: the pages are served by a plain HTTP server on the
 * Mac, and the default base URL is `http://localhost:5050`. Left alone, every capture
 * loads the guest's own empty port and the transcripts come back describing nothing --
 * with no error, because a connection refused inside Edge is not a worker failure.
 *
 * Where the lease names no `hostAddress`, it is derived from the worker's own address.
 * hostAddress used to be set only on the managed-VM path, so naming a worker explicitly --
 * A11Y_WORKER, or any pool -- silently skipped the rewrite and every capture fetched the
 * GUEST's localhost. Edge shows "localhost refused to connect", the title check rejects the
 * capture, and three attempts are burned per page before it gives up. The worker being
 * remote or explicit does not change the fact that it cannot reach our localhost.
 *
 * @param baseUrl the URL the guest was going to be given
 * @param lease the worker that will fetch it
 */
export function guestReachableUrl(baseUrl: string, lease: WorkerLease): string {
  const hostAddress = lease.hostAddress ?? hostAddressForWorker(lease.worker);
  if (!hostAddress) return baseUrl;
  const parsed = new URL(baseUrl);
  if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") return baseUrl;
  parsed.hostname = hostAddress;
  return parsed.href.replace(/\/$/, "");
}
