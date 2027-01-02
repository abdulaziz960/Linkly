/** Linkly's own support WhatsApp number: digits, country code first. */
export function supportWhatsapp(): string {
  return (process.env.SUPPORT_WHATSAPP || "966505850118").replace(/\D/g, "");
}

export function supportWhatsappUrl(text: string): string {
  return `https://wa.me/${supportWhatsapp()}?text=${encodeURIComponent(text)}`;
}
