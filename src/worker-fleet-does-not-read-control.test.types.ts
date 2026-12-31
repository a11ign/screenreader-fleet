/** A line of a published file that may name a path outside the package. */
export interface Exemption {
  file: string;
  /** The whole line, without the space around it. */
  line: string;
  reason: string;
}
