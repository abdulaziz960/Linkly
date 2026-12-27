import { listAdLeads, type AdLeadRow } from "./ad-source";
import { stagesReached } from "./lead-timeline";

/**
 * Which campaign, ad group and ad brought the most leads, and how far those leads went. A lead counts once, on the
 * ad that first brought it. "Qualified" and "booked" include leads that went further or were moved on since;
 * "sold" is what is sold now, so a sale entered by mistake and moved back is not counted.
 */

export type AdLevel = "campaign" | "group" | "ad";
export type AdStatsRow = { key: string; platform: string; name: string; parent: string; leads: number; qualified: number; booked: number; sold: number };
export type AdLevelStats = { rows: AdStatsRow[]; /** Leads whose platform did not send a name at this level. */ unnamed: number };
export type AdLeadStats = { total: number; platforms: string[]; levels: Record<AdLevel, AdLevelStats> };

const MAX_ROWS = 100;
const SOLD = "فاز";
const BOOKED = ["تم الحجز", SOLD];
const QUALIFIED = ["مؤهل", "عرض سعر", ...BOOKED];

/** Pure: the campaign / ad group / ad names of one lead ("" where the platform sent none). */
export function adNames(row: Pick<AdLeadRow, "platform" | "adId" | "headline" | "adGroupName" | "matchedBy" | "utmMedium" | "utmCampaign" | "utmContent">): { campaign: string; group: string; ad: string; adKey: string } {
  const headline = row.headline.trim();
  const group = row.adGroupName.trim();
  // Click-to-WhatsApp: the platform sends the ad's id and its headline, never the campaign.
  if (row.matchedBy !== "lead_form" && row.matchedBy !== "tracking_link") return { campaign: "", group, ad: headline || row.adId, adKey: row.adId || headline };
  if (row.platform === "meta" && row.matchedBy === "lead_form") {
    // The headline is stored as "campaign · ad"; the conversation keeps the two apart when the form opened it.
    const cut = headline.lastIndexOf(" · ");
    const own = row.utmMedium === "lead_ad" && (row.utmCampaign || row.utmContent);
    const campaign = own ? row.utmCampaign : cut < 0 ? headline : headline.slice(0, cut);
    const ad = own ? row.utmContent : cut < 0 ? "" : headline.slice(cut + 3);
    return { campaign, group, ad, adKey: ad && row.adId ? row.adId : ad };
  }
  // TikTok keeps the ad's name in adId; Snapchat keeps the form's id there, which is not an ad.
  const ad = row.platform === "tiktok" ? row.adId.trim() : "";
  return { campaign: headline, group, ad, adKey: ad };
}

/** Pure: ranks the leads by campaign, ad group and ad. `reached` holds the stages each conversation was ever moved to. */
export function summarizeAdLeads(leads: AdLeadRow[], reached: Map<string, Set<string>>): Record<AdLevel, AdLevelStats> {
  const groups: Record<AdLevel, Map<string, AdStatsRow>> = { campaign: new Map(), group: new Map(), ad: new Map() };
  const unnamed: Record<AdLevel, number> = { campaign: 0, group: 0, ad: 0 };
  for (const lead of leads) {
    const names = adNames(lead);
    const been = (stages: string[]) => stages.includes(lead.stage) || stages.some((stage) => stage !== SOLD && reached.get(lead.conversationId)?.has(stage));
    const add = (level: AdLevel, id: string[], name: string, parent: string) => {
      if (!name) {
        unnamed[level] += 1;
        return;
      }
      const key = JSON.stringify([lead.platform, ...id]);
      const row = groups[level].get(key) ?? { key, platform: lead.platform, name, parent, leads: 0, qualified: 0, booked: 0, sold: 0 };
      row.leads += 1;
      if (been(QUALIFIED)) row.qualified += 1;
      if (been(BOOKED)) row.booked += 1;
      if (lead.stage === SOLD) row.sold += 1;
      groups[level].set(key, row);
    };
    add("campaign", [names.campaign], names.campaign, "");
    add("group", [names.campaign, names.group], names.group, names.campaign);
    // The same ad name can be used in two ad groups; those are two ads.
    add("ad", [names.campaign, names.group, names.adKey], names.ad, [names.campaign, names.group].filter(Boolean).join(" · "));
  }
  const level = (name: AdLevel): AdLevelStats => ({
    rows: [...groups[name].values()].sort((a, b) => b.leads - a.leads || b.sold - a.sold || b.booked - a.booked || b.qualified - a.qualified || a.name.localeCompare(b.name)).slice(0, MAX_ROWS),
    unnamed: unnamed[name]
  });
  return { campaign: level("campaign"), group: level("group"), ad: level("ad") };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The UTC time a Riyadh calendar day starts ("" for anything that is not a day). */
function riyadhDayStart(day: string, addDays = 0): string {
  const time = DAY.test(day) ? new Date(`${day}T00:00:00+03:00`).getTime() : NaN;
  return Number.isNaN(time) ? "" : new Date(time + addDays * 86_400_000).toISOString();
}

/** `from` and `to` are Riyadh days, both included; an empty one leaves that side open. */
export async function getAdLeadStats(tenantId: string, input: { from?: string; to?: string; platform?: string }): Promise<AdLeadStats> {
  const [all, reached] = await Promise.all([
    listAdLeads(tenantId, riyadhDayStart(input.from ?? ""), riyadhDayStart(input.to ?? "", 1)),
    stagesReached(tenantId)
  ]);
  const leads = input.platform ? all.filter((lead) => lead.platform === input.platform) : all;
  return { total: leads.length, platforms: [...new Set(all.map((lead) => lead.platform))].sort(), levels: summarizeAdLeads(leads, reached) };
}
