import { notFound } from "next/navigation";
import { getRecentAdminLogs } from "../../../../lib/database";
import { prisma } from "../../../../lib/prisma";
import { getSubscriptions, getSubscriptionPayments } from "../../../../lib/subscriptions";
import { getStoredTenantGrants } from "../../../../lib/plan-grants";
import { encodeGrantKeys, grantableForPlan, getPlanRestriction, planLimit, NO_GRANTS } from "../../../../lib/plan-access";
import { applyActivity } from "../../../../lib/business-activity";
import { getTenantActivity } from "../../../../lib/tenant-activity";
import ClientActivitySelect from "./ClientActivitySelect";
import AdminPageHeader from "../../AdminPageHeader";
import ClientEmployeesPanel from "./ClientEmployeesPanel";
import ClientAccessPanel from "./ClientAccessPanel";
import ClientWorkspacesPanel from "./ClientWorkspacesPanel";
import ClientNotesPanel from "./ClientNotesPanel";
import ClientCardsPanel from "./ClientCardsPanel";
import { requirePlatformAdmin } from "../../../../lib/admin-auth";
import ClientAvatar from "../ClientAvatar";
import { getClientLogoTenantIds } from "../../../../lib/admin-client-logos";
import ProfileTabs from "./ProfileTabs";
import { ProfileChannels, ProfileConversations, ProfileTickets, ProfileTimeline, ProfileUsage } from "./ProfileSections";
import { getAdminActionLogs } from "../../../../lib/admin-audit";
import { Badge, EmptyState, LinkButton, Section, StatCard } from "../../ds/primitives";
import { formatNumber, getRenewalAlert, userLimitOf } from "../../utils";
import { formatRenewalDate } from "../clients-data";
import { LOG_TONE, PAYMENT_TONE, billingSummary, newestFirst } from "./profile-data";
import { guardPage } from "../../guard";
import CompanyNameEditor from "./CompanyNameEditor";
import ClientGroupSelect from "../ClientGroupSelect";
import { getClientGroups } from "../../../../lib/admin-client-groups";
import ClientTaxProfileEditor from "./ClientTaxProfileEditor";
import ClientNextPlanEditor from "./ClientNextPlanEditor";
import { annualInvoice } from "../clients-data";
import ClientSubscriptionEditor from "./ClientSubscriptionEditor";
import ClientManualPayment from "./ClientManualPayment";
import { agreedPriceOf } from "../../../../lib/billing-pricing";
import { isTaxCustomerTenant } from "../../../../lib/charge-amount";
import ClientTrialExtension from "./ClientTrialExtension";
import ClientAwaitPayment from "./ClientAwaitPayment";
import ClientDeleteButton from "./ClientDeleteButton";
import { getScheduledPlan } from "../../../../lib/scheduled-plan";
import { findExtraUsers } from "../../../../lib/extra-users";
import { nextInvoice } from "../../../../lib/next-invoice";
import ClientExtraUsersPanel from "./ClientExtraUsersPanel";
import { isSallaBilled } from "../../../../lib/salla-billing";
import { isShopifyBilled } from "../../../../lib/shopify-billing";

const STATUS_TONE = { نشط: "success", تجربة: "warning", متوقف: "danger", "بانتظار الدفع": "warning" } as const;

// Server timestamp for relative times; read outside render so the component stays pure.
const nowMs = () => Date.now();

export default async function AdminClientProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const denied = await guardPage("clients");
  if (denied) return denied;
  const generatedAt = nowMs();
  const { id } = await params;
  const tenantId = decodeURIComponent(id);
  const logoTenantIds = await getClientLogoTenantIds();
  const [subscriptions, payments, logs, employees] = await Promise.all([
    getSubscriptions(),
    getSubscriptionPayments({ includeUnpaidNewClients: true }),
    getRecentAdminLogs({ clientId: tenantId, limit: 300 }),
    prisma.employee.findMany({ where: { tenantId }, orderBy: { name: "asc" } })
  ]);
  const client = subscriptions.find((item) => item.tenantId === tenantId);
  if (!client) notFound();
  const onTrial = client.status === "تجربة";
  const storeManagedTrial = onTrial && (await isSallaBilled(tenantId) || await isShopifyBilled(tenantId));
  // Disabled is login-account state (by email), not an Employee column.
  const disabledAccounts = employees.length ? await prisma.userAccount.findMany({ where: { email: { in: employees.map((employee) => employee.email) }, disabled: 1 }, select: { email: true } }) : [];
  const disabledEmails = disabledAccounts.map((account) => account.email);

  const granted = encodeGrantKeys(await getStoredTenantGrants(tenantId));
  const activity = await getTenantActivity(tenantId);
  // What the client gets without anything opened by hand: the plan, adjusted for its kind of business.
  const planBase = applyActivity(NO_GRANTS, activity, client.plan);
  const planRow = await prisma.plan.findUnique({ where: { name: client.plan }, select: { allowedChannels: true, aiDailyLimit: true, aiMonthlyLimit: true, monthlyPrice: true } });
  const fmt = (value: number | null) => (value === null ? "غير محدود" : String(value));
  const planDefaults: Record<string, string> = {
    "limit:teams": fmt(planLimit(client.plan, "teams", planBase)),
    "limit:products": fmt(planLimit(client.plan, "products", planBase)),
    "limit:branches": fmt(planLimit(client.plan, "branches", planBase)),
    "limit:kbEntries": fmt(planLimit(client.plan, "kbEntries", planBase)),
    "limit:doctors": fmt(planLimit(client.plan, "doctors", planBase)),
    "limit:clinicBranches": fmt(planLimit(client.plan, "clinicBranches", planBase)),
    "limit:projects": fmt(planLimit(client.plan, "projects", planBase)),
    "num:botMaxSteps": fmt(getPlanRestriction(client.plan)?.botMaxSteps ?? null),
    "num:aiDaily": String(planRow?.aiDailyLimit ?? 0),
    "num:aiMonthly": String(planRow?.aiMonthlyLimit ?? 0),
    "num:escalationMinutes": "30"
  };

  // Extra profile tabs. Secrets (tokens, passwords) are never selected.
  const [integrations, tickets, byChannel, byStatus, actionLogs] = await Promise.all([
    prisma.integrationSetting.findMany({ where: { tenantId }, select: { id: true, provider: true, status: true, businessName: true } }),
    prisma.supportTicket.findMany({
      where: { tenantId },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: { id: true, ticketNumber: true, subject: true, status: true, priority: true, assignedAgentName: true, updatedAt: true }
    }),
    prisma.conversation.groupBy({ by: ["channel"], where: { tenantId }, _count: { _all: true } }),
    prisma.conversation.groupBy({ by: ["status"], where: { tenantId }, _count: { _all: true } }),
    getAdminActionLogs(400)
  ]);

  const clientPayments = newestFirst(payments.filter((item) => item.tenantId === tenantId));
  const clientLogs = logs; // already this client's rows, newest first
  const summary = billingSummary(clientPayments);
  const renewal = getRenewalAlert(client);
  // `amount` is what the last payment was. Once users were added (or removed again) for this client, the next one differs from it.
  const next = (await findExtraUsers(tenantId)) ? await nextInvoice(client) : null;
  const nextHint = next ? `الفاتورة القادمة ${formatNumber(next.total)} ر.س${next.extraUsers ? `، منها ${formatNumber(next.extraUsers)} مستخدمون إضافيون` : ""}` : "";

  const overviewTab = (
    <>
      <div className="ds-grid-2" style={{ alignItems: "start" }}>
        <Section title="أحدث المدفوعات" description="آخر خمس عمليات مرتبطة بهذا العميل.">
          <div className="ds-card ds-card-pad">
            {clientPayments.length === 0 ? (
              <EmptyState icon="card" title="لا توجد مدفوعات" description="ستظهر هنا عمليات الدفع عند تنفيذها." />
            ) : (
              <ul className="ds-feed">
                {clientPayments.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <Badge tone={PAYMENT_TONE[item.status] ?? "neutral"}>{item.status}</Badge>
                    <div className="ds-feed-body">
                      <strong>{formatNumber(item.amount)} ر.س · {item.source}</strong>
                      <span>{item.completedAt || item.createdAt} · <bdi dir="ltr">{item.moyasarId || "—"}</bdi></span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>

        <Section title="أحدث النشاطات" description="آخر خمس أحداث مرتبطة بهذا العميل.">
          <div className="ds-card ds-card-pad">
            {clientLogs.length === 0 ? (
              <EmptyState icon="scroll" title="لا توجد أحداث" description="ستظهر هنا أنشطة الحساب عند حدوثها." />
            ) : (
              <ul className="ds-feed">
                {clientLogs.slice(0, 5).map((item) => (
                  <li key={item.id}>
                    <Badge tone={LOG_TONE[item.level] ?? "neutral"}>{item.level}</Badge>
                    <div className="ds-feed-body">
                      <strong>{item.message}</strong>
                      <span>{item.at} · {item.source}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Section>
      </div>
    </>
  );

  // Cards are billing data: only team members with the billing permission see the tab (the API checks it again).
  const canSeeCards = Boolean(await requirePlatformAdmin("billing"));

  const tabs = [
    { id: "overview", label: "نظرة عامة", content: overviewTab },
    ...(canSeeCards ? [{ id: "cards", label: "البطاقات", content: <ClientCardsPanel tenantId={tenantId} companyName={client.companyName} /> }] : []),
    { id: "access", label: "الصلاحيات والمزايا", content: <ClientAccessPanel tenantId={tenantId} plan={client.plan} grantable={grantableForPlan(client.plan, planRow?.allowedChannels)} granted={granted} defaults={planDefaults} /> },
    { id: "workspaces", label: "مساحات العمل", content: <ClientWorkspacesPanel tenantId={tenantId} /> },
    { id: "users", label: "المستخدمون", count: employees.filter((employee) => employee.status !== "مُزال").length, content: <><ClientExtraUsersPanel tenantId={tenantId} /><ClientEmployeesPanel tenantId={tenantId} employees={employees} disabledEmails={disabledEmails} /></> },
    { id: "channels", label: "القنوات", count: integrations.length, content: <ProfileChannels integrations={integrations} /> },
    { id: "usage", label: "الاستخدام والحدود", content: <ProfileUsage employeeCount={client.employeeCount} employeeLimit={userLimitOf(client)} campaignBalance={client.campaignBalance} /> },
    { id: "conversations", label: "المحادثات", content: <ProfileConversations byChannel={byChannel.map((row) => ({ key: row.channel, count: row._count._all }))} byStatus={byStatus.map((row) => ({ key: row.status, count: row._count._all }))} /> },
    { id: "tickets", label: "التذاكر", count: tickets.length, content: <ProfileTickets tickets={tickets} now={generatedAt} /> },
    { id: "activity", label: "سجل النشاط", content: <ProfileTimeline logs={clientLogs} actions={actionLogs.filter((action) => action.targetId === tenantId).slice(0, 60)} now={generatedAt} tenantId={tenantId} /> },
    { id: "notes", label: "ملاحظات داخلية", content: <ClientNotesPanel tenantId={tenantId} generatedAt={generatedAt} /> }
  ];

  return (
    <>
      <AdminPageHeader
        eyebrow={["ملف العميل", "Client profile"]}
        title={[client.companyName, client.companyName]}
        description={["ملف موحد للاشتراك والفوترة والاستخدام وسجل الحركة.", "A unified profile for subscription, billing, usage, and activity."]}
      />

      <div className="ds-card ds-card-pad ds-profile-hero">
        <ClientAvatar tenantId={client.tenantId} name={client.companyName} hasLogo={logoTenantIds.includes(client.tenantId)} />
        <div className="ds-profile-hero-main">
          <div className="ds-profile-hero-title">
            <h2>{client.companyName}</h2>
            <Badge tone={STATUS_TONE[client.status as keyof typeof STATUS_TONE] ?? "neutral"}>{client.status}</Badge>
          </div>
          <p>{client.ownerName} · <bdi dir="ltr">{client.ownerEmail}</bdi></p>
        </div>
        <div className="ds-section-actions">
          <ClientActivitySelect tenantId={client.tenantId} activity={activity ?? ""} />
          <ClientGroupSelect tenantId={client.tenantId} group={(await getClientGroups())[client.tenantId] ?? ""} label="تصنيف العميل" prefix="التصنيف: " />
          <CompanyNameEditor tenantId={client.tenantId} companyName={client.companyName} />
          {onTrial ? (storeManagedTrial ? <Badge tone="neutral">التجربة تُدار من منصة المتجر</Badge> : <><ClientTrialExtension tenantId={client.tenantId} /><ClientAwaitPayment tenantId={client.tenantId} plan={client.plan} planMonthlyPrice={planRow?.monthlyPrice ?? 0} /></>)
            : <ClientSubscriptionEditor tenantId={client.tenantId} plan={client.plan} currentCycle={client.billingCycle} renewalAt={client.renewalAt} amount={next?.planPrice ?? client.amount} planMonthlyPrice={planRow?.monthlyPrice ?? 0} agreed={agreedPriceOf(client)} />}
          {storeManagedTrial ? null : <ClientManualPayment tenantId={client.tenantId} plan={client.plan} currentCycle={client.billingCycle} amount={client.amount} planMonthlyPrice={planRow?.monthlyPrice ?? 0} renewalAt={client.renewalAt} next={next} taxCustomer={await isTaxCustomerTenant(client.tenantId)} agreed={agreedPriceOf(client)} />}
          <ClientNextPlanEditor tenantId={client.tenantId} currentPlan={client.plan} currentCycle={client.billingCycle} plans={(await prisma.plan.findMany({ where: { active: 1 }, orderBy: { monthlyPrice: "asc" }, select: { name: true } })).map((row) => row.name)} scheduled={await getScheduledPlan(client.tenantId)} />
          <ClientTaxProfileEditor tenantId={client.tenantId} />
          <LinkButton href={`/linkly-admin007/logs?client=${client.tenantId}`} variant="outline" icon="scroll">السجل الكامل</LinkButton>
          <LinkButton href={`/linkly-admin007/payments?client=${client.tenantId}`} variant="outline" icon="card">كل المدفوعات</LinkButton>
          <ClientDeleteButton tenantId={client.tenantId} companyName={client.companyName} />
        </div>
      </div>

      <div className="ds-stat-grid" style={{ marginTop: 16 }}>
        <StatCard label="الباقة" value={client.plan} hint={`الدورة: ${client.billingCycle}`} icon="layers" />
        <StatCard
          label={onTrial ? "نهاية التجربة" : "التجديد"}
          value={client.status === "بانتظار الدفع" ? "بعد الدفع" : formatRenewalDate(client.renewalAt, true)}
          hint={renewal?.label || "الحالة طبيعية"}
          icon="calendar"
          tone={renewal ? (renewal.tier === "overdue" ? "danger" : "warning") : "neutral"}
        />
        <StatCard
          label="المستخدمون"
          value={`${formatNumber(client.employeeCount)} / ${formatNumber(userLimitOf(client))}`}
          hint={client.extraUsers ? `منهم ${formatNumber(client.extraUsers)} إضافيون فوق الباقة` : client.employeeCount > client.employeeLimit ? "فوق حد الباقة" : "ضمن حد الباقة"}
          icon="users"
          tone={client.employeeCount > userLimitOf(client) ? "warning" : "neutral"}
        />
        {client.billingCycle === "سنوي"
          ? <StatCard label="إجمالي الفاتورة السنوية" value={`${formatNumber(annualInvoice(client, planRow?.monthlyPrice).total)} ر.س`} hint={`مجموع السنة، يعادل ${formatNumber(annualInvoice(client, planRow?.monthlyPrice).monthlyEquivalent)} ر.س شهريًا${nextHint ? ` · ${nextHint}` : ""}`} icon="receipt" />
          : <StatCard label="الفاتورة الشهرية" value={`${formatNumber(client.amount)} ر.س`} hint={nextHint || "اشتراك فقط"} icon="receipt" />}
        <StatCard label="المحصَّل" value={`${formatNumber(summary.collected)} ر.س`} hint={`${formatNumber(summary.completedCount)} دفعة مكتملة من ${formatNumber(summary.paymentCount)}`} icon="wallet" tone="success" />
        <StatCard label="المستحق" value={`${formatNumber(summary.outstanding)} ر.س`} hint="دفعات قيد الانتظار" icon="clock" tone={summary.outstanding ? "warning" : "neutral"} />
        <StatCard label="المحادثات" value={formatNumber(client.conversationCount)} hint="إجمالي محادثات العميل" icon="message" />
        <StatCard label="رصيد رسائل الحملات" value={formatNumber(client.campaignBalance)} hint="رسالة متاحة" icon="zap" />
      </div>

      <ProfileTabs tabs={tabs} />
    </>
  );
}

export const metadata = { title: "تفاصيل العميل" };
