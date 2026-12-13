/** Shared validation message wording. */

/** A length limit names the longest accepted value (the limit is inclusive). */
export function maxLengthMessage(field: string, max: number): string {
  return `${field} must be at most ${max} characters`;
}
