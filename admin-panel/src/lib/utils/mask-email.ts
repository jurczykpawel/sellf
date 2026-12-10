/**
 * An address the owner recognises without revealing it to someone else holding the link:
 * the first character of the mailbox and of the domain, the rest hidden, the TLD kept
 * (jan@kowalski.pl → j***@k***.pl). A personal domain identifies the buyer too (E3-B10).
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const maskedDomain = dot > 0 ? `${domain[0]}***${domain.slice(dot)}` : '***';
  return `${email[0]}***@${maskedDomain}`;
}
