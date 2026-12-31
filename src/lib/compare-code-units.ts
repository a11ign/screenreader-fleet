/**
 * The order `sort` puts texts in when it is not told one: by their code units, the same on every computer.
 * @param left a text
 * @param right the text to compare it with
 */
export function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
