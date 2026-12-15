import type { IntegrationSettings } from "../app/dashboard/types";
import { prisma } from "./prisma";
import { buildCarouselComponent, type CarouselCardInput } from "./template-carousel";

type TemplateComponentData = {
  category: string;
  language: string;
  headerType: string;
  headerText: string;
  headerMediaHandle: string;
  message: string;
  footer: string;
  buttonType: string;
  buttonText: string;
  buttonPhone: string;
  buttonUrl: string;
  // User-supplied sample values for {{..}} body placeholders, keyed by
  // placeholder name (e.g. "1", "2" for positional). Falls back to
  // exampleValueFor()'s generic guess for any placeholder left unset.
  bodyExamples?: Record<string, string>;
  // Sample full URL for a dynamic URL button (buttonUrl ending in "{{1}}",
  // e.g. "https://linklysa.io/api/campaigns/t/{{1}}") - same review-only
  // purpose as bodyExamples, required by Meta whenever the button URL has
  // a placeholder.
  buttonUrlExample?: string;
  // Add the "إلغاء الاشتراك" quick reply. Off unless the user ticks it in the template editor:
  // a template carries only the buttons the user chose.
  unsubscribeButton?: boolean;
  // A media-card carousel template: the message body plus these cards (handles = Meta upload handles, one per card).
  carousel?: { cards: CarouselCardInput[]; handles: string[] };
};

export type MetaTemplateResult =
  | { ok: true; id: string; status: string }
  | { ok: false; error: string };

// Meta's top-level error.message is often a generic label ("Invalid
// parameter") - the actually useful, human-readable reason lives in
// error_user_msg/error_user_title (when present) or error_data.details.
// Surface whichever of those exists instead of the generic message alone.
type MetaApiError = {
  message?: string;
  error_user_title?: string;
  error_user_msg?: string;
  error_data?: { details?: string };
};

function describeMetaError(error?: MetaApiError) {
  if (!error) return "";
  const detail = error.error_user_msg || error.error_data?.details;
  if (detail && error.error_user_title) return `${error.error_user_title}: ${detail}`;
  if (detail) return detail;
  return error.message || "";
}

const statusMap: Record<string, string> = {
  APPROVED: "معتمد",
  PENDING: "قيد المراجعة",
  REJECTED: "مرفوض",
  PAUSED: "مرفوض",
  DISABLED: "مرفوض"
};

export function mapMetaStatus(status?: string) {
  return statusMap[status || "PENDING"] || "قيد المراجعة";
}

// Meta rejects template creation with a bare "Invalid parameter" whenever a
// HEADER/BODY text contains a {{..}} placeholder but the component has no
// matching `example` - it has no way to render a preview for review
// otherwise. The example values themselves are never shown to real
// customers (the actual send always supplies real values instead), so any
// plausible placeholder text satisfies it. Our own campaign convention puts
// a name first and a tracking link last (see sendWhatsAppTemplate), so the
// examples follow that shape without assuming every template uses it.
function placeholderNames(text: string) {
  return [...text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => match[1]);
}

function exampleValueFor(placeholder: string, index: number, total: number, overrides?: Record<string, string>) {
  const override = overrides?.[placeholder]?.trim();
  if (override) return override;
  if (!/^\d+$/.test(placeholder)) return `قيمة ${placeholder}`;
  if (index === total - 1 && total > 1) return "https://example.com";
  return "محمد";
}

function textExample(text: string, overrides?: Record<string, string>) {
  const placeholders = placeholderNames(text);
  if (!placeholders.length) return undefined;

  const isNamed = placeholders.some((placeholder) => !/^\d+$/.test(placeholder));
  if (isNamed) {
    return {
      body_text_named_params: placeholders.map((placeholder, index) => ({
        param_name: placeholder,
        example: exampleValueFor(placeholder, index, placeholders.length, overrides)
      }))
    };
  }

  const count = Math.max(...placeholders.map(Number));
  return {
    body_text: [Array.from({ length: count }, (_, index) => exampleValueFor(String(index + 1), index, count, overrides))]
  };
}

/** Text of the optional opt-out quick reply; a customer's tap on it is handled by lib/marketing-optout.ts. */
export const UNSUBSCRIBE_BUTTON_TEXT = "إلغاء الاشتراك";

export function buildTemplateComponents(data: TemplateComponentData) {
  const components: Array<Record<string, unknown>> = [];

  if (data.carousel) {
    // A carousel template is the body plus the cards (no template-level header, footer or buttons).
    const carouselBody = data.message.trim();
    const carouselExample = textExample(carouselBody, data.bodyExamples);
    components.push({ type: "BODY", text: carouselBody, ...(carouselExample ? { example: carouselExample } : {}) });
    components.push(buildCarouselComponent(data.carousel.handles, data.carousel.cards));
    return components;
  }

  if (data.headerType === "TEXT" && data.headerText.trim()) {
    const headerPlaceholders = placeholderNames(data.headerText);
    const headerExample = headerPlaceholders.length
      ? { header_text: [exampleValueFor(headerPlaceholders[0], 0, headerPlaceholders.length)] }
      : undefined;
    components.push({ type: "HEADER", format: "TEXT", text: data.headerText.trim(), ...(headerExample ? { example: headerExample } : {}) });
  }

  if (data.headerType === "IMAGE" && data.headerMediaHandle.trim()) {
    components.push({ type: "HEADER", format: "IMAGE", example: { header_handle: [data.headerMediaHandle.trim()] } });
  }

  if (data.headerType === "VIDEO" && data.headerMediaHandle.trim()) {
    components.push({ type: "HEADER", format: "VIDEO", example: { header_handle: [data.headerMediaHandle.trim()] } });
  }

  if (data.headerType === "DOCUMENT" && data.headerMediaHandle.trim()) {
    components.push({ type: "HEADER", format: "DOCUMENT", example: { header_handle: [data.headerMediaHandle.trim()] } });
  }

  const bodyText = data.message.trim();
  const bodyExample = textExample(bodyText, data.bodyExamples);
  components.push({ type: "BODY", text: bodyText, ...(bodyExample ? { example: bodyExample } : {}) });

  if (data.footer.trim()) {
    components.push({ type: "FOOTER", text: data.footer.trim() });
  }

  const buttons: Array<Record<string, unknown>> = [];
  if (data.buttonType !== "NONE" && data.buttonText.trim()) {
    const button: Record<string, unknown> = { text: data.buttonText.trim() };
    if (data.buttonType === "PHONE") {
      button.type = "PHONE_NUMBER";
      button.phone_number = data.buttonPhone.trim();
    } else if (data.buttonType === "URL") {
      button.type = "URL";
      button.url = data.buttonUrl.trim();
      // A URL button ending in "{{1}}" is a dynamic per-send suffix (this is
      // how a campaign's per-recipient tracking link can be a real button
      // instead of plain body text) - Meta requires a full example URL for
      // its review UI whenever that placeholder is present, same reasoning
      // as the body/header examples above.
      if (/\{\{\s*1\s*\}\}\s*$/.test(button.url as string)) {
        button.example = [data.buttonUrlExample?.trim() || (button.url as string).replace(/\{\{\s*1\s*\}\}\s*$/, "sample123")];
      }
    } else {
      button.type = "QUICK_REPLY";
    }
    buttons.push(button);
  }
  // The opt-out quick reply is added only when the user asked for it (never by default).
  if (data.unsubscribeButton === true && !buttons.some((button) => button.text === UNSUBSCRIBE_BUTTON_TEXT)) {
    buttons.push({ type: "QUICK_REPLY", text: UNSUBSCRIBE_BUTTON_TEXT });
  }
  if (buttons.length) components.push({ type: "BUTTONS", buttons });

  return components;
}

export function isMetaWhatsAppConfigured(integration: IntegrationSettings) {
  return Boolean(integration.wabaId?.trim() && integration.accessToken?.trim());
}

export async function createMetaTemplate(
  integration: IntegrationSettings,
  input: { name: string } & TemplateComponentData
): Promise<MetaTemplateResult> {
  if (input.headerType === "DOCUMENT" && !input.headerMediaHandle.trim()) {
    return { ok: false, error: "ارفع ملف PDF للعنوان أولًا." };
  }
  if (input.headerType === "IMAGE" && !input.headerMediaHandle.trim()) {
    return { ok: false, error: "ارفع صورة العنوان أولًا." };
  }
  if (input.headerType === "VIDEO" && !input.headerMediaHandle.trim()) {
    return { ok: false, error: "ارفع فيديو العنوان أولًا." };
  }

  const response = await fetch(`https://graph.facebook.com/v22.0/${integration.wabaId}/message_templates`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${integration.accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: input.name,
      language: input.language,
      category: input.category,
      components: buildTemplateComponents(input)
    })
  });

  const payload = (await response.json().catch(() => ({}))) as {
    id?: string;
    status?: string;
    error?: MetaApiError;
  };

  if (!response.ok) {
    if (payload.error) console.error("Meta template create rejected", payload.error);
    return { ok: false, error: describeMetaError(payload.error) || "تعذر إرسال القالب إلى Meta." };
  }

  return { ok: true, id: payload.id || "", status: mapMetaStatus(payload.status) };
}

export async function editMetaTemplate(
  integration: IntegrationSettings,
  metaId: string,
  input: TemplateComponentData
): Promise<MetaTemplateResult> {
  if (input.headerType === "DOCUMENT" && !input.headerMediaHandle.trim()) {
    return { ok: false, error: "ارفع ملف PDF للعنوان أولًا." };
  }
  if (input.headerType === "IMAGE" && !input.headerMediaHandle.trim()) {
    return { ok: false, error: "ارفع صورة العنوان أولًا." };
  }
  if (input.headerType === "VIDEO" && !input.headerMediaHandle.trim()) {
    return { ok: false, error: "ارفع فيديو العنوان أولًا." };
  }

  const response = await fetch(`https://graph.facebook.com/v22.0/${metaId}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${integration.accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      category: input.category,
      components: buildTemplateComponents(input)
    })
  });

  const payload = (await response.json().catch(() => ({}))) as {
    success?: boolean;
    error?: MetaApiError;
  };

  if (!response.ok || payload.success === false) {
    if (payload.error) console.error("Meta template edit rejected", payload.error);
    return { ok: false, error: describeMetaError(payload.error) || "تعذر تحديث القالب في Meta." };
  }

  return { ok: true, id: metaId, status: "قيد المراجعة" };
}

export async function deleteMetaTemplate(integration: IntegrationSettings, name: string): Promise<{ ok: boolean; error?: string }> {
  const url = new URL(`https://graph.facebook.com/v22.0/${integration.wabaId}/message_templates`);
  url.searchParams.set("name", name);

  const response = await fetch(url, {
    method: "DELETE",
    headers: {
      Authorization: `Bearer ${integration.accessToken}`
    }
  });

  const payload = (await response.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };

  if (!response.ok || payload.success === false) {
    return { ok: false, error: payload.error?.message || "تعذر حذف القالب من Meta." };
  }

  return { ok: true };
}

const templateStatusMap: Record<string, string> = {
  APPROVED: "معتمد",
  PENDING: "قيد المراجعة",
  REJECTED: "مرفوض",
  PAUSED: "مرفوض",
  DISABLED: "مرفوض"
};

function mapTemplateCategory(category: string) {
  return category === "UTILITY" ? "خدمة" : "تسويق";
}

function templateComponentText(components: Array<{ type?: string; text?: string }> | undefined, type: string) {
  return components?.find((component) => component.type === type)?.text || "";
}

function mapTemplateButtonType(type?: string) {
  if (type === "PHONE_NUMBER") return "PHONE";
  if (type === "URL") return "URL";
  if (type === "QUICK_REPLY") return "QUICK_REPLY";
  return "NONE";
}

// Pulls every template already approved on the WABA (including Meta's
// built-in "hello_world" sample, which every WhatsApp Business Account has
// pre-approved by default) into the local Template table, so a freshly
// connected account has at least one usable template immediately instead of
// waiting on a manual sync or a new template's review.
export async function syncMetaTemplates(tenantId: string, wabaId: string, accessToken: string): Promise<{ ok: boolean; synced: number; error?: string }> {
  if (!wabaId || !accessToken) return { ok: false, synced: 0, error: "بيانات ربط واتساب غير مكتملة" };

  type MetaTemplatesPage = {
    data?: Array<{
      id?: string;
      name: string;
      status?: string;
      category?: string;
      language?: string;
      components?: Array<{ type?: string; text?: string; format?: string; buttons?: Array<{ text?: string; type?: string; phone_number?: string; url?: string }> }>;
    }>;
    paging?: { next?: string };
    error?: { message?: string; code?: number; error_subcode?: number };
  };

  const templates: NonNullable<MetaTemplatesPage["data"]> = [];
  let nextUrl: string | undefined = (() => {
    const initial = new URL(`https://graph.facebook.com/v22.0/${wabaId}/message_templates`);
    initial.searchParams.set("fields", "id,name,status,category,language,components");
    initial.searchParams.set("limit", "100");
    return initial.toString();
  })();

  // Meta paginates message_templates - without following paging.next, only
  // the first ~25 (default limit) templates ever synced regardless of how
  // many the account actually has. Cap the number of pages followed so a
  // malformed/looping paging.next can't hang this request indefinitely -
  // that previously left the "syncing" button stuck forever on the client
  // since the fetch there had no timeout of its own.
  let pagesFetched = 0;
  while (nextUrl && pagesFetched < 20) {
    pagesFetched += 1;
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const pagePayload = (await response.json().catch(() => ({}))) as MetaTemplatesPage;

    if (!response.ok) {
      console.error("[meta-templates:sync]", tenantId, pagePayload.error);
      return { ok: false, synced: 0, error: pagePayload.error?.message || "تعذر جلب القوالب من Meta." };
    }

    templates.push(...(pagePayload.data || []));
    nextUrl = pagePayload.paging?.next;
  }

  const payload = { data: templates };
  const syncedAt = new Intl.DateTimeFormat("ar-SA-u-nu-latn", {
    dateStyle: "medium",
    timeStyle: "short",
    numberingSystem: "latn",
    calendar: "gregory",
    timeZone: "Asia/Riyadh"
  }).format(new Date());

  for (const template of payload.data || []) {
    const body = templateComponentText(template.components, "BODY") || "تمت المزامنة من Meta";
    const footer = templateComponentText(template.components, "FOOTER");
    const header = template.components?.find((component) => component.type === "HEADER");
    const buttons = template.components?.find((component) => component.type === "BUTTONS")?.buttons || [];
    const firstButton = buttons[0];
    const category = template.category || "MARKETING";
    const buttonType = mapTemplateButtonType(firstButton?.type);

    await prisma.template.upsert({
      where: { name_tenantId: { name: template.name, tenantId } },
      update: {
        message: body,
        type: mapTemplateCategory(category),
        category,
        language: template.language || "ar",
        status: templateStatusMap[template.status || "PENDING"] || "قيد المراجعة",
        headerType: header?.format || "NONE",
        headerText: header?.text || "",
        footer,
        buttonType,
        buttonText: firstButton?.text || "",
        buttonPhone: firstButton?.phone_number || "",
        buttonUrl: firstButton?.url || "",
        metaId: template.id || "",
        syncedAt
      },
      create: {
        id: `tmpl-${tenantId}-${template.name}`,
        tenantId,
        name: template.name,
        message: body,
        type: mapTemplateCategory(category),
        category,
        language: template.language || "ar",
        status: templateStatusMap[template.status || "PENDING"] || "قيد المراجعة",
        headerType: header?.format || "NONE",
        headerText: header?.text || "",
        headerMedia: "",
        footer,
        buttonType,
        buttonText: firstButton?.text || "",
        buttonPhone: firstButton?.phone_number || "",
        buttonUrl: firstButton?.url || "",
        metaId: template.id || "",
        syncedAt,
        lastUsed: "-"
      }
    });
  }

  // A template deleted on Meta's side (WhatsApp Manager) never disappears
  // from our own table otherwise - this only ever upserts, so a stale local
  // row (still usable for campaigns against an approval that no longer
  // exists) survives indefinitely. Only remove rows that came from a prior
  // Meta sync (metaId set) - a locally-drafted template not yet submitted
  // has no metaId and must never be swept up here.
  const currentNames = payload.data.map((template) => template.name);
  await prisma.template.deleteMany({
    where: {
      tenantId,
      metaId: { not: "" },
      ...(currentNames.length ? { name: { notIn: currentNames } } : {})
    }
  });

  return { ok: true, synced: payload.data?.length || 0 };
}
