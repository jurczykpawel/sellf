/**
 * An address the owner recognises without revealing it to someone else holding the link:
 * first character of the mailbox, the rest hidden, the domain kept (E3-B10).
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}
