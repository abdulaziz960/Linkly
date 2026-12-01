"use client";

import { useState, type FormEvent } from "react";
import type { PlanRow } from "../../types";
import { Button, Section, Switch } from "../../ds/primitives";
import { useToast } from "../../ds/Toast";
import { callAdminApi, jsonInit } from "../../content-api";
import { ACTIVITY_LABELS, isPlanOpenForActivity, type BusinessActivity } from "../../../../lib/business-activity";
import { activityPlanItems, defaultCardText } from "../../../../lib/activity-pricing";
import { planFeatures } from "../../../../lib/plan-features";
import { NO_FEATURED, itemsKey, orderedActivities, shownActivity, shownPlanName, type PlanText, type PricingDisplay } from "../../../../lib/pricing-display";

type Save = (key: string, body: Record<string, unknown>, done: string) => Promise<void>;
type CardProps = { display: PricingDisplay; save: Save; saving: string };

const grid = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", alignItems: "start" } as const;
const card = { display: "grid", gap: 12, alignContent: "start" } as const;
const row = { display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" } as const;

function PlanTextCard({ plan, display, save, saving }: CardProps & { plan: PlanRow }) {
  const saved = display.plans[plan.name];
  const [text, setText] = useState<PlanText>({ nameAr: saved?.nameAr ?? "", nameEn: saved?.nameEn ?? "", audienceAr: saved?.audienceAr ?? "", audienceEn: saved?.audienceEn ?? "" });
  const built = planFeatures[plan.name];
  const key = `plan:${plan.name}`;
  const field = (name: keyof PlanText) => ({ value: text[name], onChange: (event: { target: { value: string } }) => setText((current) => ({ ...current, [name]: event.target.value })) });

  function submit(event: FormEvent) {
    event.preventDefault();
    void save(key, { section: "plan", plan: plan.name, text }, "تم حفظ اسم الباقة ووصفها");
  }

  return (
    <form className="ds-card ds-card-pad" style={card} onSubmit={submit} aria-label={plan.name}>
      <strong>{plan.name}</strong>
      <label className="ds-field">الاسم الظاهر (عربي)<input className="ds-input" maxLength={40} placeholder={built?.shortName.ar ?? plan.name} {...field("nameAr")} /></label>
      <label className="ds-field">الاسم الظاهر (English)<input className="ds-input" dir="ltr" maxLength={40} placeholder={built?.shortName.en ?? plan.name} {...field("nameEn")} /></label>
      <label className="ds-field">الوصف (عربي)<textarea className="ds-textarea" rows={2} maxLength={200} placeholder={built?.audience.ar} {...field("audienceAr")} /></label>
      <label className="ds-field">الوصف (English)<textarea className="ds-textarea" dir="ltr" rows={2} maxLength={200} placeholder={built?.audience.en} {...field("audienceEn")} /></label>
      <Button type="submit" variant="primary" loading={saving === key}>حفظ</Button>
    </form>
  );
}

function FeaturedPicker({ plans, display, save, saving }: CardProps & { plans: PlanRow[] }) {
  const [value, setValue] = useState(display.featured);
  const builtIn = plans.find((plan) => planFeatures[plan.name]?.featured);
  return (
    <div className="ds-card ds-card-pad" style={{ ...row, alignItems: "end", marginBottom: 12 }}>
      <label className="ds-field" style={{ flex: "1 1 260px" }}>
        الباقة المميزة «الأنسب لمعظم الفرق»
        <select className="ds-select" aria-label="الباقة المميزة" value={value} onChange={(event) => setValue(event.target.value)}>
          <option value="">الأصلية{builtIn ? ` (${shownPlanName(builtIn.name, "ar", display)})` : ""}</option>
          {plans.map((plan) => <option key={plan.id} value={plan.name}>{shownPlanName(plan.name, "ar", display)}</option>)}
          <option value={NO_FEATURED}>بدون باقة مميزة</option>
        </select>
      </label>
      <Button variant="primary" loading={saving === "featured"} onClick={() => void save("featured", { section: "featured", featured: value }, "تم حفظ الباقة المميزة")}>حفظ</Button>
    </div>
  );
}

type ActivityRow = { activity: BusinessActivity; ar: string; en: string; hidden: boolean };

function ActivityList({ display, save, saving }: CardProps) {
  const [rows, setRows] = useState<ActivityRow[]>(() => orderedActivities(display).map((activity) => {
    const saved = display.activities[activity];
    return { activity, ar: saved?.ar ?? "", en: saved?.en ?? "", hidden: Boolean(saved?.hidden) };
  }));
  const change = (index: number, patch: Partial<ActivityRow>) => setRows((current) => current.map((item, at) => (at === index ? { ...item, ...patch } : item)));
  const move = (index: number, by: number) => setRows((current) => {
    const next = [...current];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    return next;
  });

  return (
    <div className="ds-card ds-card-pad" style={card}>
      {rows.map((item, index) => {
        const built = ACTIVITY_LABELS[item.activity];
        return (
          <div key={item.activity} style={{ ...row, borderBottom: "1px solid var(--ds-border)", paddingBottom: 12 }} role="group" aria-label={built.ar}>
            <div style={{ display: "flex", gap: 4 }}>
              <Button variant="outline" aria-label={`قدّم ${built.ar}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</Button>
              <Button variant="outline" aria-label={`أخّر ${built.ar}`} disabled={index === rows.length - 1} onClick={() => move(index, 1)}>↓</Button>
            </div>
            <input className="ds-input" style={{ flex: "1 1 180px", width: "auto" }} maxLength={40} aria-label={`اسم ${built.ar} بالعربية`} placeholder={built.ar} value={item.ar} onChange={(event) => change(index, { ar: event.target.value })} />
            <input className="ds-input" dir="ltr" style={{ flex: "1 1 180px", width: "auto" }} maxLength={40} aria-label={`اسم ${built.ar} بالإنجليزية`} placeholder={built.en} value={item.en} onChange={(event) => change(index, { en: event.target.value })} />
            <div style={{ ...row, flexWrap: "nowrap", minWidth: 110 }}>
              <Switch checked={!item.hidden} disabled={item.activity === "other"} label={`إظهار ${built.ar}`} onChange={(next) => change(index, { hidden: !next })} />
              <small>{item.hidden ? "مخفي" : "ظاهر"}</small>
            </div>
          </div>
        );
      })}
      <small>المخفي لا يظهر في صفحة الأسعار ولا في قائمة نوع النشاط عند التسجيل، ومشتركوه الحاليون لا يتأثرون. «نشاط آخر» يبقى ظاهرًا دائمًا.</small>
      <Button variant="primary" loading={saving === "activities"} onClick={() => void save("activities", { section: "activities", activities: rows }, "تم حفظ الأنشطة")}>حفظ الأنشطة</Button>
    </div>
  );
}

function CardTextEditor({ activity, plan, display, save, saving }: CardProps & { activity: BusinessActivity; plan: PlanRow }) {
  const saved = display.items[itemsKey(activity, plan.name)];
  const original = (lang: "ar" | "en") => defaultCardText(activity, plan, lang, display).join("\n");
  const [ar, setAr] = useState(() => saved?.ar.join("\n") || original("ar"));
  const [en, setEn] = useState(() => saved?.en.join("\n") || original("en"));
  const key = `card:${activity}:${plan.name}`;
  // The card exactly as the visitor will read it, with what is being typed now.
  const typed = (value: string) => value.split("\n").map((line) => line.trim()).filter(Boolean);
  const preview = activityPlanItems(activity, plan, "ar", { ...display, items: { ...display.items, [itemsKey(activity, plan.name)]: { ar: typed(ar), en: typed(en) } } });
  const name = shownPlanName(plan.name, "ar", display);
  const send = (items: { ar: string; en: string }, done: string) => void save(key, { section: "card", plan: plan.name, activity, items }, done);

  return (
    <div className="ds-card ds-card-pad" style={card} role="group" aria-label={`مزايا ${name}`}>
      <div style={{ ...row, justifyContent: "space-between" }}>
        <strong>{name}</strong>
        <small>{saved ? "نص معدّل" : "النص الأصلي"}</small>
      </div>
      <div style={grid}>
        <label className="ds-field">المزايا (عربي)<textarea className="ds-textarea" rows={9} value={ar} onChange={(event) => setAr(event.target.value)} /><small>كل ميزة في سطر.</small></label>
        <label className="ds-field">المزايا (English)<textarea className="ds-textarea" dir="ltr" rows={9} value={en} onChange={(event) => setEn(event.target.value)} /><small>سطر لكل ميزة بالإنجليزية.</small></label>
        <div className="ds-field">
          كما يراها العميل
          <ul style={{ margin: 0, paddingInlineStart: 18, fontWeight: 500, display: "grid", gap: 4, alignContent: "start" }}>{preview.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      </div>
      <div style={row}>
        <Button variant="primary" loading={saving === key} onClick={() => send({ ar, en }, "تم حفظ المزايا")}>حفظ</Button>
        {saved ? <Button variant="outline" disabled={saving === key} onClick={() => send({ ar: "", en: "" }, "رجع النص الأصلي")}>استرجاع النص الأصلي</Button> : null}
      </div>
    </div>
  );
}

export default function DisplayView({ plans, initial }: { plans: PlanRow[]; initial: PricingDisplay }) {
  const toast = useToast();
  const [display, setDisplay] = useState(initial);
  const [saving, setSaving] = useState("");
  // Each saved part starts again from what the server kept; parts still being typed keep their text.
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [activity, setActivity] = useState<BusinessActivity>(() => orderedActivities(initial)[0]!);
  const version = (key: string) => `${key}#${versions[key] ?? 0}`;

  const save: Save = async (key, body, done) => {
    setSaving(key);
    const result = await callAdminApi<PricingDisplay>("/api/admin/plans/display", jsonInit("PUT", body));
    setSaving("");
    if (!result.ok || !result.data) return toast("error", "تعذر الحفظ", result.error);
    setDisplay(result.data);
    setVersions((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }));
    toast("success", done);
  };

  const shared = { display, save, saving };
  const open = plans.filter((plan) => isPlanOpenForActivity(plan.name, activity));

  return (
    <>
      <p className="ds-card ds-card-pad" role="note">
        <strong>هذه الصفحة تغيّر ما يقرؤه العميل فقط.</strong> صلاحيات كل باقة وحدودها لا تتغير، فلا تكتب ميزة ليست في الباقة. تظهر التغييرات خلال نصف دقيقة تقريبًا، والحقل الفارغ يعني النص الأصلي.
      </p>

      <Section title="أسماء الباقات ووصفها" description="الاسم الجديد يظهر في صفحة الأسعار والتسجيل وصفحة اشتراك العميل. الفواتير وبقية لوحة العميل تبقى بالاسم الأساسي المكتوب أعلى كل بطاقة.">
        <FeaturedPicker key={version("featured")} plans={plans} {...shared} />
        <div style={grid}>{plans.map((plan) => <PlanTextCard key={version(`plan:${plan.name}`)} plan={plan} {...shared} />)}</div>
      </Section>

      <Section title="الأنشطة" description="أسماؤها وترتيبها وإظهارها في صفحة الأسعار.">
        <ActivityList key={version("activities")} {...shared} />
      </Section>

      <Section title="مزايا كل باقة حسب النشاط" description="سطر المستخدمين و«كل ما في الباقة السابقة» والقنوات والرسائل تُضاف تلقائيًا من إعدادات الباقة.">
        <label className="ds-field" style={{ maxWidth: 340, marginBottom: 12 }}>
          النشاط
          <select className="ds-select" aria-label="النشاط" value={activity} onChange={(event) => setActivity(event.target.value as BusinessActivity)}>
            {orderedActivities(display).map((item) => <option key={item} value={item}>{shownActivity(item, "ar", display).label}</option>)}
          </select>
        </label>
        <div style={{ display: "grid", gap: 12 }}>
          {open.map((plan) => <CardTextEditor key={`${activity}:${version(`card:${activity}:${plan.name}`)}`} activity={activity} plan={plan} {...shared} />)}
        </div>
      </Section>
    </>
  );
}
