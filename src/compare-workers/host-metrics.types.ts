/**
 * What changed between two snapshots.
 *
 * Paging is reported as a DELTA because the absolute counters are since-boot and therefore enormous
 * and useless: 6.6 GB of swap left over from an incident hours ago looks identical to a host swapping
 * right now. Only the delta distinguishes them, and that distinction was worth an afternoon.
 *
 * Every `?.` and `??` is a branch, so six inlined reads of a possibly-absent snapshot pushed diffHost
 * to a complexity of 21 against a limit of 15 -- without being any clearer than naming the read once.
 */

/**
 *
 * Named because the first attempt at annotating this called it `Record<string, number>` -- flat numbers,
 * which is what the CALL SITES read out of it and not what it is. A shape guessed from its uses is the
 * same defect as a type inferred from its defaults, one file over.
 */
export type HostSnapshot = { memory?: Record<string, number>; processes?: { residentMb: number; }[]; };

export type SampleHostOptions = { processMatch?: string; };

export type ParseIostatResult = { device: string; kbPerTransfer: number; transfersPerSecond: number; mbPerSecond: number; };

/** A figure `vm_stat` gives under a label. */
export type PageReading = (label: string) => number;

/** A snapshot as `diffHost` reads one, `sampleHost`'s own included, whose memory is `null` where `vm_stat` said nothing. */
export type ReadableSnapshot = HostSnapshot | { memory: Record<string, number> | null; processes: { residentMb: number; }[]; };
