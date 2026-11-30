// Non-bcrypt values cannot authenticate through the credentials provider.
export const PENDING_INVITE = "PENDING_INVITE";
export const GOOGLE_ONLY = "GOOGLE_OAUTH_USER";

function matchesDomainPolicy(email: string | undefined, allowWhenUnconfigured: boolean) {
  const domains = (process.env.AUTH_GOOGLE_ALLOWED_DOMAINS ?? "")
    .toLowerCase().split(",").map(domain => domain.trim()).filter(Boolean);
  const emailDomain = email?.trim().toLowerCase().split("@")[1];
  return !!emailDomain && (domains.length === 0 ? allowWhenUnconfigured : domains.includes(emailDomain));
}

export function googleDomainAllowed(email: string) {
  return matchesDomainPolicy(email, true);
}

export function isOrganizationEmail(email: string | undefined) {
  return matchesDomainPolicy(email, false);
}

export function verifiedGoogleEmail(
  email: string,
  profile?: { email?: string | null; email_verified?: boolean | null; hd?: unknown }
) {
  // Google is authoritative for Gmail and managed Google Workspace addresses.
  return profile?.email_verified === true && profile.email?.toLowerCase().trim() === email
    && (email.endsWith("@gmail.com") || (typeof profile.hd === "string" && profile.hd.length > 0))
    && googleDomainAllowed(email);
}
