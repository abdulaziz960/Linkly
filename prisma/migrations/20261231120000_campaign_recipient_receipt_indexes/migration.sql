-- WhatsApp receipts look a recipient up by message id, inbound messages by tenant and phone; without these each one walked every recipient of the tenant.
CREATE INDEX IF NOT EXISTS "campaign_recipients_message_id_idx" ON "campaign_recipients"("message_id");
CREATE INDEX IF NOT EXISTS "campaign_recipients_tenant_id_phone_idx" ON "campaign_recipients"("tenant_id", "phone");
