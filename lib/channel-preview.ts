// Server only: which signed-in accounts see a channel that is still "coming soon" for everyone else.

/**
 * Channels opened early for this account. LINKEDIN_PREVIEW_EMAILS (comma separated) names the accounts LinkedIn's reviewers and
 * the review video use; it is a server setting because this repository is public. Empty or missing: nobody.
 */
export function previewChannelsFor(email: string | null | undefined): string[] {
  const wanted = email?.trim().toLowerCase();
  if (!wanted) return [];
  const allowed = (process.env.LINKEDIN_PREVIEW_EMAILS ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(wanted) ? ["linkedin"] : [];
}
