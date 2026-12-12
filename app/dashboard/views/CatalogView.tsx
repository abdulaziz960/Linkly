"use client";

import { usePlanAccess } from "../plan-access-context";
import { confirmDialog } from "../../../lib/ui-dialogs";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { KpiRow, PageHero } from "../components/PageHero";
import { useLanguage } from "../i18n";
import CatalogIntegrationGuide from "./CatalogIntegrationGuide";
import CustomSelect from "../../components/CustomSelect";
import DailyReportPanel from "../components/DailyReportPanel";
import DiscountCodesPanel from "../components/DiscountCodesPanel";
import LoyaltyPanel from "../components/LoyaltyPanel";
import CustomerInsightsPanel from "../components/CustomerInsightsPanel";
import ProductOptionsEditor from "../components/ProductOptionsEditor";
import { optionLines, type OptionDetail } from "../../../lib/catalog-option-text";
import PickupSettingsCard from "../components/PickupSettingsCard";
import PrepTimeCard from "../components/PrepTimeCard";
import ShippingPanel from "../components/ShippingPanel";
import { thumbnailSrc } from "../../../lib/catalog-thumbnail-url";
import PaymentProvidersPanel from "../components/PaymentProvidersPanel";
import { orderMatchesQuery, shortOrderNumber } from "../../../lib/order-number";

type Product = {
  id: string;
  nameEn?: string;
  externalId: string;
  source: "manual" | "api" | "feed";
  name: string;
  description: string;
  price: number;
  currency: string;
  imageUrl: string;
  productUrl: string;
  category: string;
  sku: string;
  stock: number;
  active: boolean;
};

type Order = {
  id: string;
  customerName: string;
  customerPhone: string;
  productName: string;
  total: number;
  quantity: number;
  currency: string;
  status: "new" | "awaiting_payment" | "paid" | "cancelled" | "fulfilled";
  paymentUrl: string;
  createdAt: string;
  /** The products of an order placed from the chat cart. */
  items?: Array<{ productId: string; productName: string; productNameEn?: string; unitPrice: number; quantity: number; options?: OptionDetail[] }>;
  /** Delivery chosen for the order (the fee is in the total). */
  shipping?: { methodName: string; city: string; address: string; fee: number; eta: string };
  pickup?: { kind: "store" | "car"; plate: string; carDetails: string };
  branchName?: string; tableNumber?: number; arrivedAt?: string;
  prepMinutes?: number;
  discount?: { code: string; amount: number };
  tracking?: { stage: "preparing" | "ready" | "shipped" | "delivered"; carrier: string; trackingNumber: string; trackingUrl: string; updatedAt: string };
};

type Settings = {
  paymentEnabled: boolean;
  hasGatewayKey: boolean;
  gatewayKeyMode: "live" | "test" | "";
  feedUrl: string;
  feedIntervalMinutes: number;
  feedLastSyncedAt: string;
  feedLastStatus: string;
  feedLastMessage: string;
  canManagePayment: boolean;
  zidConnected?: boolean;
  zidCheckoutReady?: boolean;
};

type ProductForm = {
  nameEn: string;
  id?: string;
  name: string;
  price: string;
  category: string;
  sku: string;
  stock: string;
  imageUrl: string;
  productUrl: string;
  description: string;
  active: boolean;
};

const emptyForm: ProductForm = { nameEn: "", name: "", price: "", category: "", sku: "", stock: "", imageUrl: "", productUrl: "", description: "", active: true };

async function api<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; data?: T; error?: string }> {
  try {
    const response = await fetch(url, init);
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload?.ok) return { ok: false, error: payload?.error || "حدث خطأ" };
    return { ok: true, data: payload.data as T };
  } catch {
    return { ok: false, error: "تعذر الاتصال بالخادم" };
  }
}

/** Shrinks a photo to at most 1024 px and encodes it as JPEG small enough for the upload route. */
async function resizeToJpeg(file: File, maxSide = 1024, maxChars = 1.2 * 1024 * 1024): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let quality = 0.85;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length > maxChars && quality > 0.4) {
    quality -= 0.15;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  return dataUrl;
}

export default function CatalogView() {
  const { t, language } = useLanguage();
  const { blockedExtras } = usePlanAccess().access;
  const [optionsFor, setOptionsFor] = useState<{ id: string; name: string } | null>(null);
  const [tab, setTab] = useState<"products" | "categories" | "orders" | "daily" | "shipping" | "discounts" | "loyalty" | "insights" | "settings">("products");
  const [products, setProducts] = useState<Product[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [orders, setOrders] = useState<Order[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ProductForm>(emptyForm);
  const [formError, setFormError] = useState("");
  // Where the product is sold: the branches of the Branches page, each with a switch and an optional quantity.
  const [branchRows, setBranchRows] = useState<Array<{ id: string; name: string; available: boolean; stock: string }>>([]);
  const [branchesLoaded, setBranchesLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [newCategory, setNewCategory] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [menuImage, setMenuImage] = useState("");
  const [menuBusiness, setMenuBusiness] = useState("");
  const [menuBusy, setMenuBusy] = useState(false);

  useEffect(() => {
    void api<{ imageUrl: string; business: string }>("/api/catalog/menu-image").then((result) => {
      if (result.ok) {
        setMenuImage(result.data?.imageUrl ?? "");
        setMenuBusiness(result.data?.business ?? "");
      }
    });
  }, []);

  async function pickMenuImage(file: File | undefined) {
    if (!file) return;
    setMenuBusy(true);
    try {
      const dataUrl = await resizeToJpeg(file, 1600, 1.9 * 1024 * 1024);
      const result = await api<{ imageUrl: string }>("/api/catalog/menu-image", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl }) });
      if (result.ok) setMenuImage(result.data?.imageUrl ?? "");
      else setNotice({ type: "error", message: result.error || t("تعذر رفع صورة المنيو", "Could not upload the menu picture") });
    } catch {
      setNotice({ type: "error", message: t("تعذر قراءة الصورة. اختر ملف JPG أو PNG أو WebP.", "Could not read the image. Choose a JPG, PNG or WebP file.") });
    }
    setMenuBusy(false);
  }

  async function chooseBusiness(value: string) {
    setMenuBusiness(value);
    await api("/api/catalog/menu-image", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ business: value }) });
  }

  async function removeMenuPicture() {
    setMenuBusy(true);
    const result = await api("/api/catalog/menu-image", { method: "DELETE" });
    if (result.ok) setMenuImage("");
    setMenuBusy(false);
  }
  const [showUrlField, setShowUrlField] = useState(false);
  const [gatewayKey, setGatewayKey] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [feedInterval, setFeedInterval] = useState(360);
  const [notice, setNotice] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [trackOrder, setTrackOrder] = useState<Order | null>(null);
  const [trackForm, setTrackForm] = useState({ stage: "preparing", carrier: "", trackingNumber: "", trackingUrl: "", prepMinutes: "" });
  const [prepDefault, setPrepDefault] = useState(30);
  const [trackSaving, setTrackSaving] = useState(false);
  const [trackError, setTrackError] = useState("");

  // While the orders are open they refresh on their own, so a new order or an arrival shows without reloading.
  useEffect(() => {
    if (tab !== "orders") return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void api<Order[]>("/api/catalog/orders").then((result) => {
        if (result.ok) setOrders(result.data ?? []);
      });
    }, 15_000);
    return () => clearInterval(timer);
  }, [tab]);

  const load = useCallback(async () => {
    const [productsResult, ordersResult, settingsResult, categoriesResult] = await Promise.all([
      api<Product[]>("/api/catalog/products"),
      api<Order[]>("/api/catalog/orders"),
      api<Settings>("/api/catalog/settings"),
      api<string[]>("/api/catalog/categories")
    ]);
    if (categoriesResult.ok) setCategories(categoriesResult.data ?? []);
    if (productsResult.ok) setProducts(productsResult.data ?? []);
    if (ordersResult.ok) setOrders(ordersResult.data ?? []);
    if (settingsResult.ok && settingsResult.data) {
      setSettings(settingsResult.data);
      setFeedUrl(settingsResult.data.feedUrl);
      setFeedInterval(settingsResult.data.feedIntervalMinutes);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const statusLabel = (status: Order["status"]) => ({
    new: t("جديد - بحاجة متابعة", "New - needs follow-up"),
    awaiting_payment: t("بانتظار الدفع", "Awaiting payment"),
    paid: t("مدفوع", "Paid"),
    fulfilled: t("تم التسليم", "Fulfilled"),
    cancelled: t("ملغي", "Cancelled")
  })[status];

  const filteredProducts = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return products;
    return products.filter((product) => [product.name, product.category, product.sku].join(" ").toLowerCase().includes(query));
  }, [products, search]);

  // Orders: search by order number ("ORD-CF449CC2", or a part of it), customer name, phone or product.
  const filteredOrders = useMemo(() => orders.filter((order) => orderMatchesQuery(order, orderSearch)), [orders, orderSearch]);

  function openForm(product?: Product) {
    setFormError("");
    setPhoto(null);
    setShowUrlField(false);
    setForm(product ? {
      id: product.id,
      nameEn: product.nameEn ?? "",
      name: product.name,
      price: String(product.price),
      category: product.category,
      sku: product.sku,
      stock: product.stock < 0 ? "" : String(product.stock),
      imageUrl: product.imageUrl,
      productUrl: product.productUrl,
      description: product.description,
      active: product.active
    } : emptyForm);
    setFormOpen(true);
    setBranchRows([]);
    setBranchesLoaded(false);
    // A new product has no id yet: its branches come from the page's list, all switched on.
    const source = product ? api<Array<{ id: string; name: string; available: boolean; stock: number }>>(`/api/catalog/products/${product.id}/branches`) : api<Array<{ id: string; name: string }>>("/api/catalog/branches");
    void source.then((result) => {
      if (result.ok) setBranchRows((result.data ?? []).map((row) => ({ id: row.id, name: row.name, available: "available" in row ? Boolean(row.available) : true, stock: "stock" in row && typeof row.stock === "number" && row.stock >= 0 ? String(row.stock) : "" })));
      setBranchesLoaded(true);
    });
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    const body = { ...form, imageUrl: photo ? "" : form.imageUrl, stock: form.stock.trim() === "" ? -1 : Number(form.stock) };
    const result = await api<Product>(form.id ? `/api/catalog/products/${form.id}` : "/api/catalog/products", {
      method: form.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    setSaving(false);
    if (!result.ok) {
      setFormError(result.error || t("تعذر الحفظ", "Could not save"));
      return;
    }
    const savedId = form.id ?? result.data?.id;
    if (photo && savedId) {
      const uploaded = await api(`/api/catalog/products/${savedId}/image`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl: photo }) });
      if (!uploaded.ok) {
        setNotice({ type: "error", message: uploaded.error || t("تم حفظ المنتج لكن تعذر رفع الصورة", "Product saved but the photo could not be uploaded") });
      }
    }
    if (savedId && branchRows.length) {
      const saved = await api(`/api/catalog/products/${savedId}/branches`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branches: branchRows.map((row) => ({ id: row.id, available: row.available, stock: row.stock.trim() === "" ? null : Number(row.stock) })) }) });
      if (!saved.ok) setNotice({ type: "error", message: saved.error || t("تم حفظ المنتج لكن تعذر حفظ فروعه", "Product saved but its branches could not be saved") });
    }
    setFormOpen(false);
    await load();
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setFormError("");
    try {
      setPhoto(await resizeToJpeg(file));
    } catch {
      setFormError(t("تعذر قراءة الصورة. اختر ملف JPG أو PNG أو WebP.", "Could not read the image. Choose a JPG, PNG or WebP file."));
    }
  }

  async function addCategory() {
    const name = newCategory.trim();
    if (!name) return;
    const result = await api<string[]>("/api/catalog/categories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    if (result.ok) {
      setCategories(result.data ?? []);
      setNewCategory("");
    } else {
      setNotice({ type: "error", message: result.error || t("تعذر إضافة التصنيف", "Could not add the category") });
    }
  }

  async function toggleActive(product: Product) {
    await api(`/api/catalog/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ onlyActive: true, active: !product.active })
    });
    await load();
  }

  const allFilteredSelected = filteredProducts.length > 0 && filteredProducts.every((product) => selected.has(product.id));

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllFiltered() {
    setSelected((current) => {
      const next = new Set(current);
      if (allFilteredSelected) filteredProducts.forEach((product) => next.delete(product.id));
      else filteredProducts.forEach((product) => next.add(product.id));
      return next;
    });
  }

  function openTracking(order: Order) {
    setTrackError("");
    setTrackForm({
      stage: order.tracking?.stage ?? "preparing",
      carrier: order.tracking?.carrier ?? order.shipping?.methodName ?? "",
      trackingNumber: order.tracking?.trackingNumber ?? "",
      trackingUrl: order.tracking?.trackingUrl ?? "",
      prepMinutes: order.prepMinutes ? String(order.prepMinutes) : String(prepDefault)
    });
    setTrackOrder(order);
  }

  async function saveTracking() {
    if (!trackOrder) return;
    setTrackSaving(true);
    setTrackError("");
    const result = await api<{ notified: boolean }>(`/api/catalog/orders/${trackOrder.id}/tracking`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(trackForm)
    });
    setTrackSaving(false);
    if (!result.ok) {
      setTrackError(result.error || t("تعذر حفظ الشحن", "Could not save shipping"));
      return;
    }
    setTrackOrder(null);
    setNotice({ type: "success", message: result.data?.notified ? t("تم الحفظ وإشعار العميل", "Saved and the customer was notified") : t("تم الحفظ (لم يصل إشعار للعميل - ربما انتهت نافذة الـ 24 ساعة)", "Saved (the customer wasn't notified - the 24h window may have closed)") });
    await load();
  }

  /** The stage dropdown: "preparing" asks how long it takes, "shipped" asks for the shipment details, "ready" saves and tells the customer. */
  /** The order's own stage (preparing, ready, shipped, delivered), apart from its payment status. */
  async function changeOrderStage(order: Order, value: string) {
    if (value === "delivered") {
      const result = await api<{ notified: boolean }>(`/api/catalog/orders/${order.id}/tracking`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "delivered", carrier: order.tracking?.carrier ?? "" })
      });
      setNotice(result.ok ? { type: "success", message: result.data?.notified ? t("تم التحديث وإشعار العميل", "Updated and the customer was notified") : t("تم التحديث (لم يصل إشعار للعميل)", "Updated (the customer wasn't notified)") } : { type: "error", message: result.error || t("تعذر التحديث", "Could not update") });
      await load();
      return;
    }
    await changeOrderFlow(order, value);
  }

  async function changeOrderFlow(order: Order, value: string) {
    if (value === "shipped") {
      openTracking(order);
      setTrackForm((current) => ({ ...current, stage: "shipped" }));
      return;
    }
    if (value === "preparing") {
      // "Preparing" asks how long it will take (the customer is told).
      openTracking(order);
      setTrackForm((current) => ({ ...current, stage: "preparing" }));
      return;
    }
    if (value === "ready") {
      const result = await api<{ notified: boolean }>(`/api/catalog/orders/${order.id}/tracking`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: "ready", carrier: order.tracking?.carrier ?? "" })
      });
      setNotice(result.ok ? { type: "success", message: result.data?.notified ? t("تم التحديث وإشعار العميل", "Updated and the customer was notified") : t("تم التحديث (لم يصل إشعار للعميل)", "Updated (the customer wasn't notified)") } : { type: "error", message: result.error || t("تعذر التحديث", "Could not update") });
      await load();
      return;
    }
    await changeOrderStatus(order, value as Order["status"]);
  }

  async function changeOrderStatus(order: Order, status: Order["status"]) {
    await api(`/api/catalog/orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    });
    await load();
  }

  async function saveSettings(patch: Record<string, unknown>, successMessage: string) {
    setNotice(null);
    const result = await api<Settings>("/api/catalog/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch)
    });
    if (!result.ok) {
      setNotice({ type: "error", message: result.error || t("تعذر حفظ الإعدادات", "Could not save settings") });
      return false;
    }
    setSettings(result.data ?? null);
    setNotice({ type: "success", message: successMessage });
    return true;
  }

  async function syncNow() {
    setSyncing(true);
    setNotice(null);
    const result = await api<{ created: number; updated: number; skipped: number; deactivated: number }>("/api/catalog/sync", { method: "POST" });
    setSyncing(false);
    if (!result.ok) {
      setNotice({ type: "error", message: result.error || t("تعذرت المزامنة", "Sync failed") });
    } else {
      const data = result.data!;
      setNotice({ type: "success", message: t(`تمت المزامنة: ${data.created} جديد، ${data.updated} محدّث، ${data.skipped} متجاهل`, `Synced: ${data.created} new, ${data.updated} updated, ${data.skipped} skipped`) });
    }
    await load();
  }

  const canManagePayment = settings?.canManagePayment ?? false;
  const intervalOptions = [
    { value: "15", label: t("كل 15 دقيقة", "Every 15 minutes") },
    { value: "60", label: t("كل ساعة", "Every hour") },
    { value: "360", label: t("كل 6 ساعات", "Every 6 hours") },
    { value: "1440", label: t("كل 24 ساعة", "Every 24 hours") }
  ];

  return (
    <section className="page-stack">
      <PageHero
        eyebrow={t("الكتالوج والفروع", "CATALOG & BRANCHES")}
        title={t("الكتالوج", "Catalog")}
        description={t("منتجاتك وأسعارها وطلباتها وأكواد الخصم، جاهزة للطلب عبر واتساب.", "Your products, prices, orders and discount codes, ready to order on WhatsApp.")}
        chips={[t(`${products.length} منتج`, `${products.length} products`), t(`${categories.length} تصنيف`, `${categories.length} categories`), t(`${orders.length} طلب`, `${orders.length} orders`)]}
      />
      <KpiRow items={[
        { tone: "t", label: t("المنتجات", "Products"), value: products.length, note: t(`${products.filter((product) => product.active).length} ظاهرة للعملاء`, `${products.filter((product) => product.active).length} visible`) },
        { tone: "o", label: t("نفد مخزونها", "Out of stock"), value: products.filter((product) => product.stock === 0).length, note: t("تحتاج تعبئة", "Need restocking") },
        { tone: "p", label: t("التصنيفات", "Categories"), value: categories.length },
        { tone: "g", label: t("الطلبات", "Orders"), value: orders.length }
      ]} />
      <div className="section-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "products"} className={tab === "products" ? "section-tab active" : "section-tab"} onClick={() => setTab("products")}>{t("المنتجات", "Products")} <span>{products.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "categories"} className={tab === "categories" ? "section-tab active" : "section-tab"} onClick={() => setTab("categories")}>{t("التصنيفات", "Categories")} <span>{categories.length}</span></button>
        <button type="button" role="tab" aria-selected={tab === "orders"} className={tab === "orders" ? "section-tab active" : "section-tab"} onClick={() => setTab("orders")}>{t("الطلبات", "Orders")} <span>{orders.length}</span></button>
        {blockedExtras.includes("dailyClosing") ? null : <button type="button" role="tab" aria-selected={tab === "daily"} className={tab === "daily" ? "section-tab active" : "section-tab"} onClick={() => setTab("daily")}>{t("إقفال اليوم", "Daily closing")}</button>}
        <button type="button" role="tab" aria-selected={tab === "shipping"} className={tab === "shipping" ? "section-tab active" : "section-tab"} onClick={() => setTab("shipping")}>{t("الشحن", "Shipping")}</button>
        <button type="button" role="tab" aria-selected={tab === "discounts"} className={tab === "discounts" ? "section-tab active" : "section-tab"} onClick={() => setTab("discounts")}>{t("أكواد الخصم", "Discount codes")}</button>
        {blockedExtras.includes("loyalty") ? null : <button type="button" role="tab" aria-selected={tab === "loyalty"} className={tab === "loyalty" ? "section-tab active" : "section-tab"} onClick={() => setTab("loyalty")}>{t("الولاء", "Loyalty")}</button>}
        {blockedExtras.includes("loyalty") ? null : <button type="button" role="tab" aria-selected={tab === "insights"} className={tab === "insights" ? "section-tab active" : "section-tab"} onClick={() => setTab("insights")}>{t("ذكاء العملاء", "Customer insights")}</button>}
        <button type="button" role="tab" aria-selected={tab === "settings"} className={tab === "settings" ? "section-tab active" : "section-tab"} onClick={() => setTab("settings")}>{t("الدفع والمزامنة", "Payment & sync")}</button>
      </div>

      {tab === "products" ? (
        <div className="panel">
          <div className="panel-head">
            <h2>{t("المنتجات", "Products")}</h2>
            <span />
            <button className="btn soft" type="button" onClick={() => setOptionsFor({ id: "", name: "" })}>{t("خيارات لكل المنتجات", "Options for all products")}</button>
            <button className="btn primary" type="button" onClick={() => openForm()}>{t("إضافة منتج", "Add product")}</button>
          </div>
          <div className="panel-body table-wrap">
            <p className="muted-copy">{t("تظهر المنتجات النشطة للعملاء عبر خطوة \"عرض الكتالوج\" في الرد الآلي. يمكنك إضافتها يدويًا، أو مزامنتها تلقائيًا من موقعك (تبويب الدفع والمزامنة).", "Active products are shown to customers through the \"Show catalog\" step of the auto-reply. Add them by hand, or sync them automatically from your website (Payment & sync tab).")}</p>
            <div className="seg-toolbar"><input className="catalog-search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t("بحث في المنتجات", "Search products")} placeholder={t("ابحث بالاسم أو التصنيف أو الرمز", "Search by name, category or SKU")} /><span className="seg-total-pill">{t("الإجمالي", "Total")}: <b>{filteredProducts.length}</b></span></div>
            {notice ? <p className={`automation-feedback ${notice.type}`} role="status">{notice.message}</p> : null}
            {products.length > 0 ? (
              <div className="catalog-bulk-bar">
                <label className="catalog-bulk-check"><input type="checkbox" checked={allFilteredSelected} onChange={toggleAllFiltered} /><span>{t("تحديد الكل", "Select all")}</span></label>
                <span className="catalog-bulk-count">{selected.size > 0 ? t(`${selected.size} محدد`, `${selected.size} selected`) : t(`${products.length} منتج`, `${products.length} products`)}</span>
              </div>
            ) : null}
            <table className="mobile-card-table camp-table">
              <thead><tr><th>{t("المنتج", "Product")}</th><th>{t("السعر", "Price")}</th><th>{t("التصنيف", "Category")}</th><th>{t("المخزون", "Stock")}</th><th>{t("المصدر", "Source")}</th><th>{t("الحالة", "Status")}</th><th>{t("إجراء", "Action")}</th></tr></thead>
              <tbody>
                {filteredProducts.map((product) => (
                  <tr key={product.id}>
                    <td>
                      <span className="catalog-product-cell">
                        <input type="checkbox" aria-label={t("تحديد المنتج", "Select product")} checked={selected.has(product.id)} onChange={() => toggleSelected(product.id)} />
                        {product.imageUrl ? <img src={thumbnailSrc(product.imageUrl)} alt="" width={40} height={40} loading="lazy" decoding="async" className="catalog-thumb" /> : <span className="catalog-thumb catalog-thumb-empty" aria-hidden="true">{(product.name.trim()[0] || "؟")}</span>}
                        <b>{language === "en" && product.nameEn ? product.nameEn : product.name}</b>
                      </span>
                    </td>
                    <td data-label={t("السعر", "Price")}>{product.price} {t("ر.س", "SAR")}</td>
                    <td data-label={t("التصنيف", "Category")}>{product.category || "-"}</td>
                    <td data-label={t("المخزون", "Stock")}>{product.stock < 0 ? t("غير محدد", "Not tracked") : product.stock === 0 ? t("نفد", "Out of stock") : product.stock}</td>
                    <td data-label={t("المصدر", "Source")}>{product.source === "manual" ? t("يدوي", "Manual") : product.source === "feed" ? t("ملف الموقع", "Website feed") : "API"}</td>
                    <td data-label={t("الحالة", "Status")}><span className={product.active ? "state ok" : "state muted"}><i className="camp-dot" />{product.active ? t("ظاهر", "Visible") : t("مخفي", "Hidden")}</span></td>
                    <td className="row-actions" data-label={t("إجراء", "Action")}>
                      <button className="btn soft" type="button" onClick={() => openForm(product)}>{t("تعديل", "Edit")}</button>
                      <button className="btn soft" type="button" onClick={() => setOptionsFor({ id: product.id, name: product.name })}>{t("الخيارات", "Options")}</button>
                      <button className="btn soft" type="button" onClick={() => toggleActive(product)}>{product.active ? t("إخفاء", "Hide") : t("إظهار", "Show")}</button>
                    </td>
                  </tr>
                ))}
                {!filteredProducts.length ? <tr><td colSpan={7}>{loading ? t("جاري التحميل...", "Loading...") : t("لا توجد منتجات بعد. أضف أول منتج أو اربط موقعك.", "No products yet. Add your first product or connect your website.")}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "products" ? (
        <div className="panel menu-image-card">
          <div className="panel-head"><h2>{t("نوع النشاط وصورة المنيو", "Business type and menu picture")}</h2></div>
          <div className="panel-body">
            <label className="menu-business-field"><span>{t("نوع نشاطك (يفعّل صورة المنيو)", "Your business type (switches on the menu picture)")}</span>
              <CustomSelect value={menuBusiness} onChange={(value) => void chooseBusiness(value)} options={[{ value: "", label: t("غير ذلك", "Other") }, { value: "restaurant", label: t("مطعم", "Restaurant") }, { value: "cafe", label: t("كوفي", "Cafe") }, { value: "shop", label: t("محل", "Shop") }, { value: "offline", label: t("أوفلاين", "Offline") }]} />
            </label>
            {menuBusiness ? <>
            <p className="muted-copy">{t("ارفع صورة منيو المطعم كاملة. عند فتح العميل للكتالوج في واتساب تصله صورة المنيو أولًا، وتحتها قائمة الأصناف والأسعار.", "Upload the picture of the whole menu. When a customer opens the catalog on WhatsApp they get the menu picture first, with the list of items and prices below it.")}</p>
            <div className="menu-image-row">
              {menuImage ? <img src={menuImage} alt={t("صورة المنيو", "Menu picture")} className="menu-image-preview" /> : null}
              <label className="btn soft">{menuBusy ? t("جاري الرفع...", "Uploading...") : menuImage ? t("استبدال الصورة", "Replace picture") : t("رفع صورة المنيو", "Upload menu picture")}<input type="file" accept="image/*" hidden disabled={menuBusy} onChange={(event) => { void pickMenuImage(event.target.files?.[0]); event.target.value = ""; }} /></label>
              {menuImage ? <button className="btn soft danger" type="button" disabled={menuBusy} onClick={() => void removeMenuPicture()}>{t("إزالة", "Remove")}</button> : null}
            </div>
            </> : null}
          </div>
        </div>
      ) : null}

      {tab === "categories" ? (
        <div className="panel">
          <div className="panel-head">
            <h2>{t("التصنيفات", "Categories")}</h2>
            <span />
          </div>
          <div className="panel-body">
            <p className="muted-copy">{t("سجّل تصنيفات منتجاتك هنا ثم اخترها من بطاقة المنتج. يرى العميل في واتساب قائمة بالأقسام ثم منتجات القسم الذي يختاره.", "Register your product categories here, then pick one on the product card. On WhatsApp customers see a list of sections, then the products of the one they choose.")}</p>
            <div className="category-add">
              <input value={newCategory} onChange={(event) => setNewCategory(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void addCategory(); } }} placeholder={t("اسم التصنيف الجديد", "New category name")} maxLength={80} aria-label={t("اسم التصنيف", "Category name")} />
              <button className="btn primary" type="button" disabled={!newCategory.trim()} onClick={() => void addCategory()}>{t("إضافة تصنيف", "Add category")}</button>
            </div>
            {notice ? <p className={`automation-feedback ${notice.type}`} role="status">{notice.message}</p> : null}
            {categories.length ? (
              <div className="category-grid">
                {categories.map((name) => {
                  const count = products.filter((product) => product.category === name).length;
                  return (
                    <div className="category-card" key={name}>
                      <span className="category-card-icon" aria-hidden="true">▦</span>
                      <div className="category-card-text">
                        <strong>{name}</strong>
                        <small>{count} {t(count === 1 ? "منتج" : "منتجات", count === 1 ? "product" : "products")}</small>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : <p className="empty-note">{t("لا توجد تصنيفات بعد. أضف أول تصنيف من الأعلى.", "No categories yet. Add the first one above.")}</p>}
          </div>
        </div>
      ) : null}


      {tab === "orders" ? <PrepTimeCard onLoaded={(minutes) => setPrepDefault(minutes)} /> : null}

      {tab === "orders" ? (
        <div className="panel">
          <div className="panel-head"><h2>{t("الطلبات", "Orders")}</h2></div>
          <div className="panel-body table-wrap">
            <input className="catalog-search" value={orderSearch} onChange={(event) => setOrderSearch(event.target.value)} placeholder={t("ابحث برقم الطلب (مثل ORD-CF449CC2) أو اسم العميل أو جواله", "Search by order number (e.g. ORD-CF449CC2), customer or phone")} aria-label={t("بحث في الطلبات", "Search orders")} />
            <table className="mobile-card-table">
              <thead><tr><th>{t("رقم الطلب", "Order no.")}</th><th>{t("التاريخ", "Date")}</th><th>{t("العميل", "Customer")}</th><th>{t("المنتج", "Product")}</th><th>{t("المبلغ", "Amount")}</th><th>{t("الحالة", "Status")}</th><th>{t("حالة الطلب", "Order stage")}</th></tr></thead>
              <tbody>
                {filteredOrders.map((order) => (
                  <tr key={order.id}>
                    <td data-label={t("رقم الطلب", "Order no.")} dir="ltr"><b>{shortOrderNumber(order.id)}</b></td>
                    <td>{new Date(order.createdAt).toLocaleString("ar-SA-u-nu-latn", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Riyadh" })}</td>
                    <td data-label={t("العميل", "Customer")}>{order.customerName || "-"}<br /><small dir="ltr">{order.customerPhone}</small></td>
                    <td data-label={t("المنتج", "Product")}>
                      {order.items?.length
                        ? order.items.map((item, index) => <div key={`${item.productId}-${index}`}>{language === "en" && item.productNameEn ? item.productNameEn : item.productName} × {item.quantity}{item.options?.length ? <div className="order-item-options">{optionLines(item.options, language === "en" ? "en" : "ar").map((line) => <small key={line}>{line}</small>)}</div> : null}</div>)
                        : <>{order.productName}{order.quantity > 1 ? ` × ${order.quantity}` : ""}</>}
                      {order.discount ? <div><small>{t("كود الخصم", "Code")}: {order.discount.code} (-{order.discount.amount})</small></div> : null}
                      {order.arrivedAt && order.status !== "fulfilled" && order.status !== "cancelled" ? <div><strong style={{ color: "#b42318" }}>🚗 {t("العميل وصل وينتظر", "Customer is outside")}</strong></div> : null}
                      {order.tableNumber ? <div><strong>{t("طاولة", "Table")} {order.tableNumber}</strong></div> : null}
                      {order.branchName ? <div><small>{t("الفرع", "Branch")}: {order.branchName}</small></div> : null}
                      {order.pickup ? <div><small>{order.pickup.kind === "car" ? t("استلام من السيارة", "Car pickup") : t("استلام من المحل", "Store pickup")}{order.pickup.plate ? ` — ${t("اللوحة", "Plate")}: ${order.pickup.plate}` : ""}{order.pickup.carDetails ? ` — ${order.pickup.carDetails}` : ""}</small></div> : null}
                      {order.shipping ? <div><small>{t("التوصيل", "Delivery")}: {order.shipping.methodName} {t("←", "→")} {order.shipping.city} ({order.shipping.fee > 0 ? `${order.shipping.fee} ${t("ر.س", "SAR")}` : t("مجاني", "free")})<br />{order.shipping.address}</small></div> : null}
                    </td>
                    <td data-label={t("المبلغ", "Amount")}>{order.total} {t("ر.س", "SAR")}</td>
                    <td data-label={t("الحالة", "Status")}>
                      <CustomSelect
                        value={order.status}
                        ariaLabel={t("حالة الدفع", "Payment status")}
                        onChange={(value) => void changeOrderStatus(order, value as Order["status"])}
                        options={[
                          { value: "paid", label: statusLabel("paid") },
                          { value: "awaiting_payment", label: statusLabel("awaiting_payment") },
                          { value: "cancelled", label: statusLabel("cancelled") },
                          // An order that is "new" (placed without online payment) or "fulfilled" keeps showing that until it is changed.
                          ...(order.status === "new" || order.status === "fulfilled" ? [{ value: order.status, label: statusLabel(order.status) }] : [])
                        ]}
                      />
                    </td>
                    <td data-label={t("حالة الطلب", "Order stage")}>
                      {order.status === "paid" || order.status === "fulfilled" || order.status === "new" ? (
                        <>
                          <CustomSelect
                            value={order.tracking?.stage ?? ""}
                            ariaLabel={t("حالة الطلب", "Order stage")}
                            onChange={(value) => void changeOrderStage(order, value)}
                            options={[
                              ...(order.tracking ? [] : [{ value: "", label: t("لم تُحدَّد", "Not set") }]),
                              { value: "preparing", label: t("قيد التجهيز", "Preparing") },
                              { value: "ready", label: t("جاهز للاستلام", "Ready for pickup") },
                              { value: "shipped", label: t("تم الشحن", "Shipped") },
                              { value: "delivered", label: t("تم التسليم", "Delivered") }
                            ]}
                          />
                          {order.tracking?.trackingNumber ? <div><small dir="ltr">{order.tracking.trackingNumber}</small></div> : null}
                          {order.tracking?.stage === "shipped" ? <button className="btn soft" type="button" onClick={() => openTracking(order)}>{t("بيانات الشحن", "Shipping details")}</button> : null}
                        </>
                      ) : "-"}
                    </td>
                  </tr>
                ))}
                {!filteredOrders.length ? <tr><td colSpan={7}>{loading ? t("جاري التحميل...", "Loading...") : orders.length ? t("لا توجد طلبات تطابق بحثك.", "No orders match your search.") : t("لا توجد طلبات بعد.", "No orders yet.")}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "daily" && !blockedExtras.includes("dailyClosing") ? <DailyReportPanel /> : null}

      {tab === "shipping" ? <><PickupSettingsCard /><ShippingPanel /></> : null}

      {tab === "discounts" ? <DiscountCodesPanel zidConnected={Boolean(settings?.zidConnected)} /> : null}

      {tab === "loyalty" && !blockedExtras.includes("loyalty") ? <LoyaltyPanel /> : null}
      {tab === "insights" && !blockedExtras.includes("loyalty") ? <CustomerInsightsPanel /> : null}

      {optionsFor ? <ProductOptionsEditor productId={optionsFor.id} productName={optionsFor.name} onClose={() => setOptionsFor(null)} /> : null}

      {tab === "settings" ? (
        <div className="catalog-settings">
          {notice ? <p className={`automation-feedback ${notice.type}`} role="status">{notice.message}</p> : null}

          {settings?.zidConnected ? (
            <div className="panel">
              <div className="panel-head"><h2>{t("متجر زد مربوط", "Zid store connected")}</h2></div>
              <div className="panel-body">
                <p>{t("المنتجات والدفع يُدارون من زد: تُسحب منتجاتك من متجرك، والشراء من الواتساب يُنشئ الطلب في زد ويصل العميل رابط دفع زد.", "Products and payment are managed by Zid: your store's products are pulled in, and buying from WhatsApp creates the order in Zid with a Zid payment link.")}</p>
                <p className="muted-copy">{settings.zidCheckoutReady ? t("الشراء من واتساب مفعّل.", "Buying from WhatsApp is on.") : t("لتفعيل الشراء من واتساب: التكاملات ← زد ← تبويب «الشراء من واتساب».", "To turn on buying from WhatsApp: Integrations → Zid → the \"Buy from WhatsApp\" tab.")}</p>
                <p className="muted-copy">{t("بوابة دفع ميسر ورابط ملف المنتجات غير مطلوبين مع زد، فأُخفيا لتفادي التعارض.", "A Moyasar gateway and a product feed URL aren't needed with Zid, so they're hidden to avoid conflicts.")}</p>
              </div>
            </div>
          ) : (
            <>
          <div className="panel">
            <div className="panel-head"><h2>{t("طرق الدفع", "Payment methods")}</h2></div>
            <div className="panel-body">
              <p className="muted-copy">{t("الدفع يتم عبر حساباتك أنت، والمبلغ يصل مباشرة لك - لنكلي لا يستلم ولا يحتفظ بأي مبالغ. فعّل ما يناسبك، وعند إيقاف الجميع يُسجَّل الطلب ويتواصل معه موظف.", "Payments go through YOUR own accounts and the money lands directly with you - Linkly never holds funds. Turn on what suits you; when all are off the order is recorded and an employee follows up.")}</p>
              <div className="pay-grid">
                <div className="pay-card">
                  <div className="pay-card-head">
                    <div className="pay-card-title">
                      <h3>{t("ميسر (بطاقات / مدى / Apple Pay)", "Moyasar (cards / mada / Apple Pay)")}</h3>
                      <small>{t("رابط دفع آمن داخل المحادثة", "Secure payment link in the chat")}</small>
                    </div>
                    {!settings?.hasGatewayKey ? <span className="pay-pill off">{t("غير مربوط", "Not set up")}</span> : settings.paymentEnabled ? <span className={`pay-pill ${settings.gatewayKeyMode === "live" ? "on" : "test"}`}>{settings.gatewayKeyMode === "live" ? t("مفعّل", "On") : t("مفعّل (تجريبي)", "On (test)")}</span> : <span className="pay-pill off">{t("متوقف", "Off")}</span>}
                  </div>
                  {canManagePayment ? (
                    <>
                      <label className="pay-switch">
                        <input
                          type="checkbox"
                          checked={Boolean(settings?.paymentEnabled)}
                          disabled={!settings?.hasGatewayKey}
                          aria-label={t("تفعيل الدفع", "Enable payment")}
                          onChange={(event) => void saveSettings({ paymentEnabled: event.target.checked }, event.target.checked ? t("تم تفعيل الدفع", "Payment enabled") : t("تم إيقاف الدفع", "Payment disabled"))}
                        />
                        <span>{settings?.paymentEnabled ? t("ظاهر لعملائك عند الدفع", "Shown to customers at checkout") : t("غير ظاهر لعملائك", "Not shown to customers")}</span>
                      </label>
                      <div className="pay-fields">
                        <label className="reengagement-field">
                          <span>{t("المفتاح السري (Secret Key)", "Secret Key")}</span>
                          <input type="password" autoComplete="off" value={gatewayKey} onChange={(event) => setGatewayKey(event.target.value)} placeholder={settings?.hasGatewayKey ? "••••••••••••" : "sk_live_..."} dir="ltr" />
                          <small>
                            {settings?.hasGatewayKey
                              ? t(`مفتاح محفوظ (${settings.gatewayKeyMode === "live" ? "وضع حقيقي" : "وضع تجريبي"}). اكتب مفتاحًا جديدًا لاستبداله.`, `Key saved (${settings.gatewayKeyMode === "live" ? "live mode" : "test mode"}). Enter a new one to replace it.`)
                              : t("من لوحة ميسر ← الإعدادات ← مفاتيح API. يُخزَّن مشفّرًا.", "From the Moyasar dashboard → Settings → API keys. Stored encrypted.")}
                          </small>
                        </label>
                      </div>
                      <div className="pay-card-foot">
                        <button className="btn primary" type="button" disabled={!gatewayKey.trim()} onClick={async () => { if (await saveSettings({ gatewaySecretKey: gatewayKey.trim() }, t("تم حفظ مفتاح الدفع", "Payment key saved"))) setGatewayKey(""); }}>{t("حفظ المفتاح", "Save key")}</button>
                        {settings?.hasGatewayKey ? <button className="btn danger" type="button" onClick={async () => { if (await confirmDialog(t("حذف مفتاح الدفع وإيقاف الدفع؟", "Remove the payment key and turn payment off?"), { confirmLabel: t("حذف المفتاح", "Remove key"), cancelLabel: t("تراجع", "Cancel") })) void saveSettings({ clearGatewayKey: true }, t("تم حذف المفتاح", "Key removed")); }}>{t("حذف المفتاح", "Remove key")}</button> : null}
                      </div>
                    </>
                  ) : (
                    <p className="pay-hint">{t("إعدادات الدفع متاحة لمالك الحساب فقط.", "Payment settings are available to the account owner only.")}</p>
                  )}
                </div>

                <PaymentProvidersPanel canManage={canManagePayment} />
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head"><h2>{t("مزامنة المنتجات من موقعك", "Sync products from your website")}</h2></div>
            <div className="panel-body">
              <p className="muted-copy">{t("ضع رابط ملف المنتجات في موقعك (JSON أو XML أو CSV - مثل ملف Google Merchant)، وسيسحب لنكلي المنتجات ويحدّثها تلقائيًا. المنتجات التي تُحذف من الملف تُخفى من الكتالوج.", "Enter your website's product file URL (JSON, XML or CSV - e.g. a Google Merchant feed) and Linkly pulls and refreshes the products automatically. Products removed from the file are hidden from the catalog.")}</p>
              <div className="pay-card" style={{ marginTop: 14 }}>
                <div className="pay-fields" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>
                  <label className="reengagement-field">
                    <span>{t("رابط ملف المنتجات", "Product feed URL")}</span>
                    <input type="url" value={feedUrl} onChange={(event) => setFeedUrl(event.target.value)} placeholder="https://example.com/products.json" dir="ltr" />
                  </label>
                  <label className="reengagement-field">
                    <span>{t("مدة التحديث التلقائي", "Auto-refresh interval")}</span>
                    <CustomSelect value={String(feedInterval)} options={intervalOptions} onChange={(value) => setFeedInterval(Number(value))} />
                  </label>
                </div>
                <div className="pay-card-foot">
                  <button className="btn primary" type="button" onClick={() => void saveSettings({ feedUrl: feedUrl.trim(), feedIntervalMinutes: feedInterval }, t("تم حفظ إعدادات المزامنة", "Sync settings saved"))}>{t("حفظ", "Save")}</button>
                  <button className="btn soft" type="button" disabled={syncing || !settings?.feedUrl} onClick={() => void syncNow()}>{syncing ? t("جاري المزامنة...", "Syncing...") : t("مزامنة الآن", "Sync now")}</button>
                </div>
                {settings?.feedLastSyncedAt ? (
                  <p className={settings.feedLastStatus === "error" ? "form-error" : "pay-hint"}>
                    {t("آخر مزامنة:", "Last sync:")} {new Date(settings.feedLastSyncedAt).toLocaleString("ar-SA-u-nu-latn", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" })} - {settings.feedLastMessage}
                  </p>
                ) : null}
              </div>
            </div>
          </div>

            </>
          )}

          <div className="panel">
            <div className="panel-head"><h2>{t("موقع مبرمج خصيصًا؟ اربطه عبر API", "Custom-built website? Connect via API")}</h2></div>
            <div className="panel-body">
              <p>{t("أنشئ مفتاح API من صفحة \"المطورون\"، ثم أرسل منتجات موقعك إلى لنكلي كلما تغيّرت (حتى 100 منتج في الطلب الواحد). إعادة إرسال نفس externalId تحدّث المنتج بدل تكراره.", "Create an API key on the Developers page, then push your website's products to Linkly whenever they change (up to 100 per request). Re-sending the same externalId updates the product instead of duplicating it.")}</p>
              <button className="primary-btn" type="button" onClick={() => setGuideOpen(true)}>{t("دليل الربط للمبرمج (PHP, Node, Python…)", "Developer guide (PHP, Node, Python…)")}</button>
              <pre className="code-block">{`curl -X POST https://linklysa.io/api/v1/products \\
  -H "Authorization: Bearer lk_xxxxxxxxxxxxxxxxxxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"products":[{"externalId":"sku-1001","name":"قميص قطن","price":149.5,"imageUrl":"https://example.com/shirt.jpg","productUrl":"https://example.com/p/1001","category":"ملابس","stock":12,"description":"قميص قطن 100%"}]}'

# حذف منتج: DELETE https://linklysa.io/api/v1/products/sku-1001`}</pre>
            </div>
          </div>
        </div>
      ) : null}

      {trackOrder ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setTrackOrder(null)}>
          <form className="account-modal form-modal" role="dialog" aria-modal="true" aria-label={t("شحن الطلب", "Order shipping")} onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); void saveTracking(); }}>
            <header className="modal-head"><button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setTrackOrder(null)}>×</button><h2>{t("شحن الطلب", "Order shipping")} <span dir="ltr">{shortOrderNumber(trackOrder.id)}</span></h2></header>
            <div className="account-modal-body form-grid">
              <label className="reengagement-field"><span>{t("المرحلة", "Stage")}</span>
                <CustomSelect value={trackForm.stage} ariaLabel={t("مرحلة الشحن", "Shipping stage")} onChange={(value) => setTrackForm({ ...trackForm, stage: value })} options={[{ value: "preparing", label: t("قيد التجهيز", "Preparing") }, { value: "ready", label: t("جاهز للاستلام", "Ready for pickup") }, { value: "shipped", label: t("تم الشحن", "Shipped") }, { value: "delivered", label: t("تم التسليم", "Delivered") }]} />
              </label>
              {trackForm.stage === "preparing" ? (
                <label className="reengagement-field"><span>{t("وقت التجهيز بالدقائق (يصل العميل إشعار به)", "Preparation time in minutes (the customer is told)")}</span><input type="number" min={1} max={1440} dir="ltr" value={trackForm.prepMinutes} onChange={(event) => setTrackForm({ ...trackForm, prepMinutes: event.target.value })} /></label>
              ) : null}
              {trackForm.stage === "shipped" ? (
                <>
                  <label className="reengagement-field"><span>{t("شركة الشحن", "Carrier")}</span><input value={trackForm.carrier} onChange={(event) => setTrackForm({ ...trackForm, carrier: event.target.value })} /></label>
                  <label className="reengagement-field"><span>{t("رقم الشحنة", "Tracking number")}</span><input dir="ltr" value={trackForm.trackingNumber} onChange={(event) => setTrackForm({ ...trackForm, trackingNumber: event.target.value })} /></label>
                  <label className="reengagement-field"><span>{t("رابط التتبع (اختياري)", "Tracking link (optional)")}</span><input type="url" dir="ltr" value={trackForm.trackingUrl} onChange={(event) => setTrackForm({ ...trackForm, trackingUrl: event.target.value })} placeholder="https://" /></label>
                </>
              ) : null}
              <p className="muted-copy">{t("يصل العميل إشعار في الواتساب عند الحفظ، وبإمكانه كتابة «تتبع طلبي» في أي وقت.", "The customer gets a WhatsApp message when you save, and can type \"تتبع طلبي\" any time.")}</p>
              {trackError ? <p className="form-error">{trackError}</p> : null}
            </div>
            <footer className="modal-foot"><button className="btn soft" type="button" onClick={() => setTrackOrder(null)}>{t("إلغاء", "Cancel")}</button><button className="btn primary" type="submit" disabled={trackSaving}>{trackSaving ? t("جاري الحفظ", "Saving") : t("حفظ وإشعار العميل", "Save and notify")}</button></footer>
          </form>
        </div>
      ) : null}

      {guideOpen ? <CatalogIntegrationGuide onClose={() => setGuideOpen(false)} /> : null}

      {formOpen ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setFormOpen(false)}>
          <form className="account-modal form-modal" role="dialog" aria-modal="true" aria-label={t("منتج", "Product")} onSubmit={submitProduct} onClick={(event) => event.stopPropagation()}>
            <header className="modal-head"><button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setFormOpen(false)}>×</button><h2>{form.id ? t("تعديل منتج", "Edit product") : t("إضافة منتج", "Add product")}</h2></header>
            <div className="account-modal-body form-grid">
              <label><span>{t("اسم المنتج", "Name")}</span><input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required maxLength={120} /></label>
              <label><span>{t("الاسم بالإنجليزية (اختياري، يظهر عند تشغيل اللوحة بالإنجليزية)", "English name (optional, shown when the dashboard is in English)")}</span><input dir="ltr" value={form.nameEn} onChange={(event) => setForm({ ...form, nameEn: event.target.value })} maxLength={120} /></label>
              <div className="split-fields">
                <label><span>{t("السعر (ر.س)", "Price (SAR)")}</span><input type="number" min={0} step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} required /></label>
                <label><span>{t("المخزون (اتركه فارغًا لعدم التتبع)", "Stock (blank = not tracked)")}</span><input type="number" min={0} value={form.stock} onChange={(event) => setForm({ ...form, stock: event.target.value })} /></label>
              </div>
              <div className="split-fields">
                <label><span>{t("التصنيف", "Category")}</span><CustomSelect value={form.category} onChange={(value) => setForm({ ...form, category: value })} options={[{ value: "", label: t("بدون تصنيف", "No category") }, ...[...new Set([...categories, form.category].filter(Boolean))].map((name) => ({ value: name, label: name }))]} /></label>
                <label><span>{t("الرمز (SKU)", "SKU")}</span><input value={form.sku} onChange={(event) => setForm({ ...form, sku: event.target.value })} maxLength={80} dir="ltr" /></label>
              </div>
              <div className="catalog-photo-field">
                <span>{t("صورة المنتج", "Product photo")}</span>
                {photo || form.imageUrl ? <img src={photo || form.imageUrl} alt="" width={96} height={96} className="catalog-thumb" /> : null}
                <input type="file" accept="image/*" onChange={(event) => void pickPhoto(event.target.files?.[0])} />
                {photo || form.imageUrl ? <button className="btn soft" type="button" onClick={() => { setPhoto(null); setForm({ ...form, imageUrl: "" }); }}>{t("إزالة الصورة", "Remove photo")}</button> : null}
                <button className="btn soft" type="button" onClick={() => setShowUrlField(!showUrlField)}>{t("أو استخدم رابط صورة", "Or use an image link")}</button>
                {showUrlField ? <input type="url" value={photo ? "" : form.imageUrl} onChange={(event) => { setPhoto(null); setForm({ ...form, imageUrl: event.target.value }); }} placeholder="https://..." dir="ltr" /> : null}
              </div>
              <label><span>{t("رابط صفحة المنتج في موقعك (اختياري)", "Product page URL on your site (optional)")}</span><input type="url" value={form.productUrl} onChange={(event) => setForm({ ...form, productUrl: event.target.value })} placeholder="https://..." dir="ltr" /></label>
              <label><span>{t("الوصف", "Description")}</span><textarea rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={2000} /></label>
              <div className="field-group">
                <span>{t("الفروع المتوفر فيها هذا المنتج", "Branches where this product is available")}</span>
                {branchRows.length ? branchRows.map((row, index) => (
                  <div className="branch-pick" key={row.id}>
                    <label className="automation-switch"><input type="checkbox" checked={row.available} onChange={(event) => setBranchRows(branchRows.map((item, i) => (i === index ? { ...item, available: event.target.checked } : item)))} /><span>{row.name}</span></label>
                    {row.available ? <input type="number" min={1} dir="ltr" value={row.stock} placeholder={t("الكمية (اختياري)", "Quantity (optional)")} onChange={(event) => setBranchRows(branchRows.map((item, i) => (i === index ? { ...item, stock: event.target.value } : item)))} /> : null}
                  </div>
                )) : <small className="field-hint">{branchesLoaded ? t("لا توجد فروع. أضف فروعك من صفحة «الفروع» لتظهر هنا.", "No branches yet. Add them on the Branches page and they appear here.") : t("جاري تحميل الفروع...", "Loading branches...")}</small>}
                {branchRows.length ? <small className="field-hint">{t("اترك الكمية فارغة إن لم تكن تحسب المخزون في الفرع. العميل لا يرى الكمية المتبقية.", "Leave the quantity empty if you do not count stock at the branch. Customers never see the remaining quantity.")}</small> : null}
              </div>
              <label className="automation-switch"><input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /><span>{form.active ? t("ظاهر للعملاء", "Visible to customers") : t("مخفي", "Hidden")}</span></label>
              {formError ? <p className="form-error">{formError}</p> : null}
            </div>
            <footer className="modal-foot"><button className="btn soft" type="button" onClick={() => setFormOpen(false)}>{t("إلغاء", "Cancel")}</button><button className="btn primary" type="submit" disabled={saving}>{saving ? t("جاري الحفظ", "Saving") : t("حفظ", "Save")}</button></footer>
          </form>
        </div>
      ) : null}
    </section>
  );
}
