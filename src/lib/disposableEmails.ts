// Disposable / throwaway email domain blocklist.
// Used by the invite flow to reject signups from services that don't require
// a real address, which would otherwise let a bot farm invite rewards.
//
// Keep this list small and well-known — false positives (blocking a legit
// user) are worse than a single bad actor. Add to this list as abuse appears.
const DISPOSABLE_DOMAINS = new Set<string>([
  "mailinator.com",
  "tempmail.com",
  "temp-mail.org",
  "guerrillamail.com",
  "10minutemail.com",
  "trashmail.com",
  "fakeinbox.com",
  "maildrop.cc",
  "yopmail.com",
  "getairmail.com",
  "sharklasers.com",
  "spam4.me",
  "throwawaymail.com",
  "mailcatch.com",
  "dispostable.com",
  "mintemail.com",
  "mohmal.com",
  "tempinbox.com",
  "tempr.email",
  "discard.email",
  "emailondeck.com",
  "mailnesia.com",
  "tempmailer.com",
  "jetable.org",
  "mytemp.email",
  "anonbox.net",
  "getnada.com",
  "mail-temporaire.fr",
  "spamgourmet.com",
  "trbvm.com",
]);

export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const domain = email.slice(at + 1).toLowerCase().trim();
  return DISPOSABLE_DOMAINS.has(domain);
}
