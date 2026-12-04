// The email inbox also accepts non-Gmail mail, but its conversations do not
// record a trustworthy per-message provider. Exclude the whole channel so
// historical Gmail content cannot reach an AI provider after a reconnect.
export const GOOGLE_AI_EXCLUDED_CHANNELS = ["email", "gmail", "youtube", "google_maps"] as const;
export function isGoogleAiExcludedChannel(channel: string): boolean {
  return (GOOGLE_AI_EXCLUDED_CHANNELS as readonly string[]).includes(channel);
}
