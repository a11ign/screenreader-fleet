/** Which address this host and a worker can reach each other on. */
import { type NetworkInterfaceInfo, networkInterfaces } from "node:os";

import type { WorkerLease } from "../local-vm.types.ts";

const IPV4_OCTETS = 4;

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

/**
 * This host's address as seen from a worker at `workerUrl`, when the two share a subnet.
 * Returns undefined for a hostname, or for a worker somewhere we have no interface onto --
 * in which case the caller must be told where to reach us rather than have it guessed.
 */
export function hostAddressForWorker(workerUrl: string): string | undefined {
  try {
    const { hostname } = new URL(workerUrl);
    return ipv4ToInt(hostname) === null ? undefined : hostAddressFor(hostname);
  } catch {
    return undefined;
  }
}

/**
 * This host's address on the same subnet as the guest -- the gateway end of UTM's shared
 * network (bridge100 on macOS). Derived by matching interfaces against `guestIp`
 * rather than assuming the usual `x.y.z.1`, because guessing an address that silently does
 * not answer is worse than reporting that we could not find one.
 */
export function hostAddressFor(guestIp: string): string | undefined {
  const guest = ipv4ToInt(guestIp);
  if (guest === null) return undefined;
  const addresses = Object.values(networkInterfaces()).filter((ofInterface) => ofInterface !== undefined).flat();
  return addresses.find((address) => isOnSubnetOf(address, guest))?.address;
}

/**
 * Both sides go through the same int32 coercion, so addresses above 2^31 comparing as negative is
 * harmless here.
 *
 * @param candidate one address of one of this host's interfaces
 * @param guest the guest's address as a number
 */
function isOnSubnetOf(candidate: NetworkInterfaceInfo, guest: number) {
  if (candidate.family !== "IPv4" || candidate.internal) return false;
  const host = ipv4ToInt(candidate.address);
  const mask = ipv4ToInt(candidate.netmask);
  if (host === null || mask === null) return false;
  return (host & mask) === (guest & mask);
}

/** A dotted `ip` as a number, or null when it is not one. */
function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".").map(Number);
  if (parts.length !== IPV4_OCTETS || parts.some((n) => !Number.isSafeInteger(n) || n < 0 || n > 255)) return null;
  return parts.reduce((accumulator, octet) => accumulator * 256 + octet, 0);
}
