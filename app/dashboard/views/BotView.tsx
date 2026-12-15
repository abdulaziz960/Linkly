"use client";

import PageHeader from "../components/PageHeader";
import LineIcon, { type LineIconName } from "../components/LineIcon";
import { useWorkspaces } from "../workspaces/WorkspacesContext";
import type { WorkspaceAssignee } from "../../../lib/workspaces/types";
import { DragEvent, FormEvent, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "../i18n";
import { usePlanAccess } from "../plan-access-context";
import { useClinic } from "../hooks/use-clinic";
import { BOT_STEP_BLURBS } from "../../../lib/feature-blurbs";
import { isBotStepOffered } from "../../../lib/plan-access";
import { upgradeTargetForBotStep, REGULAR_PLAN } from "../../../lib/plan-access";
import CustomSelect from "../../components/CustomSelect";
import type { Employee, Team } from "../types";
import { channelNames } from "../../channel-names";
import { mediaAccept, mediaChoose, mediaFileLooksRight, mediaKindByType, mediaLimitHint, mediaUploadFirst, mediaWrongFile, readFileAsDataUrl, uploadFailureMessage } from "../media-kinds";

type BotListOption = { id: string; label: string; next: string | null };

type BotNodeContent =
  | { kind: "message"; text: string; next: string | null }
  | { kind: "list"; text: string; options: BotListOption[]; navOptions?: boolean }
  | { kind: "team"; teamName: string }
  | { kind: "employee"; employeeName: string }
  | { kind: "close"; text: string }
  | { kind: "knowledgeBase"; noMatchText: string; next: string | null }
  | { kind: "aiReply"; next: string | null }
  | { kind: "catalog"; text: string; next: string | null }
  | { kind: "branch"; text: string; next: string | null }
  | { kind: "booking"; text: string; next: string | null }
  | { kind: "media"; mediaId: string; mediaName: string; caption: string; next: string | null };

type BotNode = {
  id: string;
  type: string;
  title: string;
  content: BotNodeContent;
  x: number;
  y: number;
};

type BotChannel = "whatsapp" | "telegram" | "instagram" | "facebook" | "x" | "website";

type ReadyNodeTemplate = {
  key: string;
  type: string;
  title: string;
  content:
    | { kind: "message"; text: string; nextKey?: string }
    | { kind: "list"; text: string; options: Array<{ label: string; nextKey?: string }> }
    | { kind: "team"; teamName: string }
    | { kind: "close"; text: string };
};

type ReadyStep = {
  id: string;
  icon: LineIconName;
  title: string;
  description: string;
  nodes: ReadyNodeTemplate[];
  kind?: "flow" | "step";
};

const nodeTypes = ["إرسال رسالة", "إرسال صورة", "إرسال فيديو", "إرسال مستند", "إرسال قائمة قصيرة", "إرسال قائمة طويلة", "رد من قاعدة المعرفة", "رد AI تلقائي", "عرض الكتالوج", "تتبع الطلب", "أقرب فرع", "حجز موعد", "تحويل لفريق", "تحويل لموظف", "إغلاق المحادثة"];
const LIST_NODE_TYPES = new Set(["إرسال قائمة قصيرة", "إرسال قائمة طويلة"]);
const TERMINAL_NODE_TYPES = new Set(["تحويل لفريق", "تحويل لموظف", "إغلاق المحادثة"]);

const nodeTypeLabelsEn: Record<string, string> = {
  "إرسال رسالة": "Send a message",
  "إرسال صورة": "Send an image",
  "إرسال فيديو": "Send a video",
  "إرسال مستند": "Send a document",
  "إرسال قائمة قصيرة": "Send a short list",
  "إرسال قائمة طويلة": "Send a long list",
  "رد من قاعدة المعرفة": "Knowledge Base reply",
  "رد AI تلقائي": "Automatic AI reply",
  "عرض الكتالوج": "Show the catalog",
  "تتبع الطلب": "Track the order",
  "أقرب فرع": "Nearest branch",
  "حجز موعد": "Book an appointment",
  "تحويل لفريق": "Transfer to a team",
  "تحويل لموظف": "Transfer to an employee",
  "إغلاق المحادثة": "Close the conversation"
};

const readySteps: ReadyStep[] = [
  {
    id: "welcome",
    icon: "greet",
    title: "رسالة ترحيب",
    description: "ترحيب مختصر يوضح للعميل أن الرد فوري.",
    nodes: [{ key: "welcome", type: "إرسال رسالة", title: "الترحيب", content: { kind: "message", text: "أهلًا وسهلًا بك 👋\nيسعدنا خدمتك، اختر من القائمة التالية ما يناسبك." } }]
  },
  {
    id: "main-menu",
    icon: "menu",
    title: "قائمة الخدمات",
    description: "ثلاثة خيارات جاهزة توجّه العميل للمسار الصحيح.",
    nodes: [{ key: "menu",
      type: "إرسال قائمة قصيرة",
      title: "القائمة الرئيسية",
      content: { kind: "list", text: "كيف نقدر نساعدك؟", options: [{ label: "الخدمات والأسعار" }, { label: "متابعة طلب" }, { label: "التحدث مع موظف" }] }
    }]
  },
  {
    id: "pricing",
    icon: "price",
    title: "الخدمات والأسعار",
    description: "رد جاهز لعرض الخدمات ثم دعوة العميل للتواصل.",
    nodes: [{ key: "pricing", type: "إرسال رسالة", title: "الخدمات والأسعار", content: { kind: "message", text: "يسعدنا توضيح الخدمات والأسعار المناسبة لك. اكتب الخدمة المطلوبة وسيتواصل معك الفريق بالتفاصيل." } }]
  },
  {
    id: "order-status",
    icon: "search",
    title: "متابعة طلب",
    description: "يطلب رقم الطلب من العميل بطريقة واضحة.",
    nodes: [{ key: "order", type: "إرسال رسالة", title: "متابعة طلب", content: { kind: "message", text: "أرسل رقم الطلب أو رقم الجوال المسجل، وسيقوم الفريق بمتابعته معك." } }]
  },
  {
    id: "transfer",
    icon: "handover",
    title: "تحويل لموظف",
    description: "يحوّل المحادثة مباشرة إلى فريق خدمة العملاء.",
    nodes: [{ key: "transfer", type: "تحويل لفريق", title: "تحويل للدعم", content: { kind: "team", teamName: "__DEFAULT_TEAM__" } }]
  },
  {
    id: "close",
    icon: "check",
    title: "إنهاء المحادثة",
    description: "رسالة ختامية ثم إغلاق المحادثة.",
    nodes: [{ key: "close", type: "إغلاق المحادثة", title: "إنهاء المحادثة", content: { kind: "close", text: "شكرًا لتواصلك معنا، سعدنا بخدمتك 🌟" } }]
  },
  {
    id: "customer-service-flow",
    icon: "bolt",
    title: "مسار خدمة عملاء كامل",
    description: "ترحيب + قائمة خدمات + متابعة طلب + تحويل للدعم.",
    kind: "flow",
    nodes: [
      { key: "welcome", type: "إرسال رسالة", title: "الترحيب", content: { kind: "message", text: "أهلًا وسهلًا بك 👋\nيسعدنا خدمتك، اختر من القائمة التالية ما يناسبك.", nextKey: "menu" } },
      { key: "menu", type: "إرسال قائمة قصيرة", title: "القائمة الرئيسية", content: { kind: "list", text: "كيف نقدر نساعدك؟", options: [{ label: "الخدمات والأسعار", nextKey: "pricing" }, { label: "متابعة طلب", nextKey: "order" }, { label: "التحدث مع موظف", nextKey: "transfer" }] } },
      { key: "pricing", type: "إرسال رسالة", title: "الخدمات والأسعار", content: { kind: "message", text: "يسعدنا توضيح الخدمات والأسعار المناسبة لك. اكتب الخدمة المطلوبة وسيتواصل معك الفريق بالتفاصيل." } },
      { key: "order", type: "إرسال رسالة", title: "متابعة طلب", content: { kind: "message", text: "أرسل رقم الطلب أو رقم الجوال المسجل، وسيقوم الفريق بمتابعته معك." } },
      { key: "transfer", type: "تحويل لفريق", title: "تحويل للدعم", content: { kind: "team", teamName: "__DEFAULT_TEAM__" } }
    ]
  }
];

// English card text for the ready-made steps library (the steps' own message text stays in the customers' language).
const readyStepTextEn: Record<string, { title: string; description: string }> = {
  welcome: { title: "Welcome message", description: "A short greeting that tells the customer the reply is instant." },
  "main-menu": { title: "Services menu", description: "Three ready options that guide the customer to the right path." },
  pricing: { title: "Services and prices", description: "A ready reply that shows your services, then invites the customer to get in touch." },
  "order-status": { title: "Order follow-up", description: "Asks the customer for their order number clearly." },
  transfer: { title: "Hand over to an agent", description: "Moves the conversation straight to the customer service team." },
  close: { title: "End the conversation", description: "A closing message, then the conversation is closed." },
  "customer-service-flow": { title: "Full customer service flow", description: "Welcome + services menu + order follow-up + hand over to support." }
};

// The ready steps' own customer-facing text in English, used when the dashboard is in English.
const readyStepContentEn: Record<string, string> = {
  "الترحيب": "Welcome",
  "أهلًا وسهلًا بك 👋\nيسعدنا خدمتك، اختر من القائمة التالية ما يناسبك.": "Welcome 👋\nWe're happy to help - please choose from the menu below.",
  "القائمة الرئيسية": "Main menu",
  "كيف نقدر نساعدك؟": "How can we help you?",
  "الخدمات والأسعار": "Services and prices",
  "متابعة طلب": "Order follow-up",
  "التحدث مع موظف": "Talk to an agent",
  "يسعدنا توضيح الخدمات والأسعار المناسبة لك. اكتب الخدمة المطلوبة وسيتواصل معك الفريق بالتفاصيل.": "We'd be glad to explain our services and prices. Tell us which service you need and our team will get in touch with the details.",
  "أرسل رقم الطلب أو رقم الجوال المسجل، وسيقوم الفريق بمتابعته معك.": "Send your order number or registered mobile number, and our team will follow it up with you.",
  "تحويل للدعم": "Transfer to support",
  "إنهاء المحادثة": "End conversation",
  "شكرًا لتواصلك معنا، سعدنا بخدمتك 🌟": "Thank you for contacting us, it was a pleasure to help 🌟"
};

function nodeTypeLabel(type: string, t: (ar: string, en: string) => string) {
  return t(type, nodeTypeLabelsEn[type] || type);
}

const channels: { id: BotChannel; label: string }[] = [
  { id: "whatsapp", label: channelNames.whatsapp.ar },
  { id: "telegram", label: channelNames.telegram.ar },
  { id: "instagram", label: channelNames.instagram.ar },
  { id: "facebook", label: channelNames.facebook.ar },
  { id: "x", label: channelNames.x.ar },
  { id: "website", label: channelNames.website.ar }
];

const channelLabelsEn: Record<BotChannel, string> = {
  whatsapp: channelNames.whatsapp.en,
  telegram: channelNames.telegram.en,
  instagram: channelNames.instagram.en,
  facebook: channelNames.facebook.en,
  x: channelNames.x.en,
  website: channelNames.website.en
};

function emptyContentFor(type: string): BotNodeContent {
  if (LIST_NODE_TYPES.has(type)) return { kind: "list", text: "", options: [{ id: crypto.randomUUID(), label: "", next: null }] };
  if (type === "تحويل لفريق") return { kind: "team", teamName: "" };
  if (type === "تحويل لموظف") return { kind: "employee", employeeName: "" };
  if (type === "إغلاق المحادثة") return { kind: "close", text: "" };
  if (type === "رد من قاعدة المعرفة") return { kind: "knowledgeBase", noMatchText: "", next: null };
  if (type === "رد AI تلقائي") return { kind: "aiReply", next: null };
  if (type === "عرض الكتالوج") return { kind: "catalog", text: "", next: null };
  if (type === "أقرب فرع") return { kind: "branch", text: "", next: null };
  if (type === "حجز موعد") return { kind: "booking", text: "", next: null };
  if (mediaKindByType[type]) return { kind: "media", mediaId: "", mediaName: "", caption: "", next: null };
  return { kind: "message", text: "", next: null };
}

// Node cards aren't a fixed height (content wraps), so connector anchors use
// an approximate box rather than measuring the real DOM element.
const NODE_WIDTH = 260;
const NODE_HEIGHT = 90;
const OPTION_ROW_HEIGHT = 34;
const START_POSITION = { x: 24, y: 160 };
const DRAG_CLICK_THRESHOLD = 5;

function outgoingLinks(node: BotNode): Array<{ from: string; to: string }> {
  if ((node.content.kind === "message" || node.content.kind === "knowledgeBase" || node.content.kind === "aiReply" || node.content.kind === "catalog" || node.content.kind === "branch" || node.content.kind === "booking" || node.content.kind === "media") && node.content.next) return [{ from: node.id, to: node.content.next }];
  if (node.content.kind === "list") {
    return node.content.options.filter((option) => option.next).map((option) => ({ from: `${node.id}:${option.id}`, to: option.next as string }));
  }
  return [];
}

// Where a connector dot sits for a given row, in canvas coordinates, and
// which node/option it belongs to - shared by both the dot rendering and the
// hit-testing that resolves a drag-to-connect drop.
function connectorAnchors(node: BotNode): Array<{ key: string; optionId: string | null; x: number; y: number }> {
  if (node.content.kind === "message" || node.content.kind === "knowledgeBase" || node.content.kind === "aiReply" || node.content.kind === "catalog" || node.content.kind === "branch" || node.content.kind === "booking" || node.content.kind === "media") {
    return [{ key: node.id, optionId: null, x: node.x + NODE_WIDTH, y: node.y + 28 }];
  }
  if (node.content.kind === "list") {
    return node.content.options.map((option, index) => ({
      key: `${node.id}:${option.id}`,
      optionId: option.id,
      x: node.x + NODE_WIDTH,
      y: node.y + 56 + index * OPTION_ROW_HEIGHT + OPTION_ROW_HEIGHT / 2
    }));
  }
  return [];
}

export default function BotView({ teams, employees }: { teams: Team[]; employees: Employee[] }) {
  const workspaces = useWorkspaces();
  const [otherStaff, setOtherStaff] = useState<WorkspaceAssignee[]>([]);
  const workspacesOn = Boolean(workspaces.state);
  useEffect(() => {
    if (!workspacesOn) return;
    let cancelled = false;
    void workspaces.loadAssignees().then((rows) => { if (!cancelled) setOtherStaff(rows.filter((row) => !row.ownProject)); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspacesOn]);
  const { t } = useLanguage();
  const { access, requestUpgrade } = usePlanAccess();
  const clinic = useClinic();
  const isStepTypeLocked = (type: string) => access.botNodeTypes !== "*" && !access.botNodeTypes.includes(type);
  const stepTypeUpgradePlan = (type: string) => upgradeTargetForBotStep(type);
  const [channel, setChannel] = useState<BotChannel>("whatsapp");
  const [builderOpen, setBuilderOpen] = useState(false);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [nodes, setNodes] = useState<BotNode[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [nodeType, setNodeType] = useState(nodeTypes[0]);
  const [nodeTitle, setNodeTitle] = useState("");
  const [draftContent, setDraftContent] = useState<BotNodeContent>(emptyContentFor(nodeTypes[0]));
  // The option being dragged and the one it hovers, while reordering a list step's options.
  const [dragOptionId, setDragOptionId] = useState("");
  const [dragOverOptionId, setDragOverOptionId] = useState("");
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [connectingFrom, setConnectingFrom] = useState<{ nodeId: string; optionId: string | null; x: number; y: number } | null>(null);
  const [dragPoint, setDragPoint] = useState<{ x: number; y: number } | null>(null);
  const [draggedLibraryId, setDraggedLibraryId] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<"all" | "step" | "flow">("all");
  const [mobilePanel, setMobilePanel] = useState<"library" | "canvas">("library");
  const [zoom, setZoom] = useState(1);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; pointerId: number; startClientX: number; startClientY: number; origX: number; origY: number; moved: boolean } | null>(null);
  const visibleReadySteps = useMemo(
    // A ready step (or flow) that uses something outside the package is not offered.
    () => readySteps.filter((item) => (libraryFilter === "all" || (item.kind || "step") === libraryFilter) && item.nodes.every((node) => isBotStepOffered(access, node.type))),
    [libraryFilter, access]
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      const [settingsRes, nodesRes] = await Promise.all([
        fetch(`/api/bot/settings?channel=${channel}`).then((response) => response.json()).catch(() => null),
        fetch(`/api/bot/nodes?channel=${channel}`).then((response) => response.json()).catch(() => null)
      ]);
      if (cancelled) return;
      setEnabled(settingsRes?.ok ? Boolean(settingsRes.data?.enabled) : false);
      const loadedNodes: BotNode[] = nodesRes?.ok ? nodesRes.data || [] : [];
      const needsLayout = loadedNodes.length > 0 && loadedNodes.every((node) => !node.x && !node.y);
      setNodes(needsLayout ? loadedNodes.map((node, index) => ({ ...node, x: START_POSITION.x + 320 + index * 320, y: START_POSITION.y })) : loadedNodes);
      setFeedback(null);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [channel]);

  // Safety net: if the connection drag ends outside the canvas (no capture
  // is held on the dot, so a release there never reaches the canvas's own
  // pointerup handler), still clear the draft line instead of leaving it
  // stuck on screen.
  useEffect(() => {
    if (!connectingFrom) return;
    const clear = () => {
      setConnectingFrom(null);
      setDragPoint(null);
    };
    window.addEventListener("pointerup", clear);
    return () => window.removeEventListener("pointerup", clear);
  }, [connectingFrom]);

  async function persistNodes(nextNodes: BotNode[], previousNodes = nodes) {
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(`/api/bot/nodes?channel=${channel}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodes: nextNodes.map(({ id, type, title, content, x, y }) => ({ id, type, title, content, x, y })) })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || t("تعذر حفظ الخطوات", "Could not save the steps"));
      setNodes(payload.data || nextNodes);
      setFeedback({ type: "success", message: "تم حفظ مسار الرد الآلي تلقائيًا." });
      return true;
    } catch (error) {
      setNodes(previousNodes);
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "تعذر حفظ الخطوات." });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled() {
    const next = !enabled;
    setEnabled(next);
    setFeedback(null);
    try {
      const response = await fetch(`/api/bot/settings?channel=${channel}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next })
      });
      if (!response.ok) throw new Error(t("تعذر تغيير حالة الرد الآلي", "Could not change the auto-reply status"));
      setFeedback({ type: "success", message: next ? "تم تشغيل الرد الآلي لهذه القناة." : "تم إيقاف الرد الآلي لهذه القناة." });
    } catch (error) {
      setEnabled(!next);
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "تعذر تغيير حالة الرد الآلي." });
    }
  }

  function uniqueTitle(title: string, reserved: Set<string>) {
    if (!reserved.has(title)) {
      reserved.add(title);
      return title;
    }
    let counter = 2;
    while (reserved.has(`${title} ${counter}`)) counter += 1;
    const unique = `${title} ${counter}`;
    reserved.add(unique);
    return unique;
  }

  function instantiateReadyStep(item: ReadyStep, origin?: { x: number; y: number }): BotNode[] {
    const reserved = new Set(nodes.map((node) => node.title));
    const idByKey = new Map(item.nodes.map((node) => [node.key, `local-${crypto.randomUUID()}`]));
    const baseX = origin?.x ?? (nodes.length ? Math.max(...nodes.map((node) => node.x)) + 320 : START_POSITION.x + 320);
    const baseY = origin?.y ?? START_POSITION.y;

    return item.nodes.map((node, index) => {
      let content: BotNodeContent;
      if (node.content.kind === "message") {
        content = { kind: "message", text: t(node.content.text, readyStepContentEn[node.content.text] ?? node.content.text), next: node.content.nextKey ? idByKey.get(node.content.nextKey) || null : null };
      } else if (node.content.kind === "list") {
        content = {
          kind: "list",
          text: t(node.content.text, readyStepContentEn[node.content.text] ?? node.content.text),
          options: node.content.options.map((option) => ({ id: crypto.randomUUID(), label: t(option.label, readyStepContentEn[option.label] ?? option.label), next: option.nextKey ? idByKey.get(option.nextKey) || null : null }))
        };
      } else if (node.content.kind === "team") {
        content = { kind: "team", teamName: node.content.teamName === "__DEFAULT_TEAM__" ? teams[0]?.name || "" : node.content.teamName };
      } else {
        content = { kind: "close", text: t(node.content.text, readyStepContentEn[node.content.text] ?? node.content.text) };
      }

      return {
        id: idByKey.get(node.key) as string,
        type: node.type,
        title: uniqueTitle(t(node.title, readyStepContentEn[node.title] ?? node.title), reserved),
        content,
        x: Math.max(START_POSITION.x + 300, baseX + (index % 3) * 320),
        y: Math.max(24, baseY + Math.floor(index / 3) * 210)
      };
    });
  }

  async function insertReadyStep(item: ReadyStep, origin?: { x: number; y: number }) {
    if (saving) return;
    const additions = instantiateReadyStep(item, origin);
    const nextNodes = [...nodes, ...additions];
    setNodes(nextNodes);
    await persistNodes(nextNodes, nodes);
    setMobilePanel("canvas");
  }

  function startLibraryDrag(event: DragEvent<HTMLElement>, item: ReadyStep) {
    setDraggedLibraryId(item.id);
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData("application/x-audiencew-bot", item.id);
  }

  async function handleLibraryDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (saving) return;
    const id = event.dataTransfer.getData("application/x-audiencew-bot") || draggedLibraryId;
    setDraggedLibraryId(null);
    const item = readySteps.find((step) => step.id === id);
    if (!item) return;
    await insertReadyStep(item, canvasPoint(event.clientX, event.clientY));
  }

  function openAddModal() {
    if (access.botMaxSteps !== null && nodes.length >= access.botMaxSteps) {
      requestUpgrade({
        title: t("الرد الآلي في باقتك بسيط", "Auto-reply is basic on your plan"),
        description: t(`باقتك الحالية تدعم حتى ${access.botMaxSteps} خطوات في الرد الآلي.`, `Your current plan supports up to ${access.botMaxSteps} auto-reply steps.`),
        targetPlan: REGULAR_PLAN
      });
      return;
    }
    setEditingNodeId(null);
    setNodeType(nodeTypes[0]);
    setNodeTitle("");
    setDraftContent(emptyContentFor(nodeTypes[0]));
    setBuilderOpen(true);
  }

  function openEditModal(node: BotNode) {
    setEditingNodeId(node.id);
    setNodeType(node.type);
    setNodeTitle(node.title);
    setDraftContent(node.content);
    setBuilderOpen(true);
  }

  function changeNodeType(nextType: string) {
    if (isStepTypeLocked(nextType) && nextType !== nodes.find((node) => node.id === editingNodeId)?.type) {
      requestUpgrade({
        title: t("هذه الخطوة غير متاحة في باقتك", "This step isn't in your plan"),
        description: t(`خطوة «${nodeTypeLabel(nextType, t)}» غير متاحة في باقتك الحالية.`, `The "${nodeTypeLabel(nextType, t)}" step isn't included in your current plan.`),
        targetPlan: stepTypeUpgradePlan(nextType),
        blurb: BOT_STEP_BLURBS[nextType]
      });
      return;
    }
    setNodeType(nextType);
    // Only reset the draft when switching to a genuinely different shape -
    // flipping between the two list types should keep the options typed so far.
    const sameShape = LIST_NODE_TYPES.has(nextType) && draftContent.kind === "list";
    setDraftContent(sameShape ? draftContent : emptyContentFor(nextType));
  }

  // Clears any connection pointing at a step that no longer exists, so
  // deleting a step can never leave a dangling reference behind.
  function pruneLinksTo(list: BotNode[], removedId: string): BotNode[] {
    return list.map((node) => {
      if ((node.content.kind === "message" || node.content.kind === "knowledgeBase" || node.content.kind === "aiReply" || node.content.kind === "catalog" || node.content.kind === "branch" || node.content.kind === "booking" || node.content.kind === "media") && node.content.next === removedId) {
        return { ...node, content: { ...node.content, next: null } };
      }
      if (node.content.kind === "list") {
        return { ...node, content: { ...node.content, options: node.content.options.map((option) => (option.next === removedId ? { ...option, next: null } : option)) } };
      }
      return node;
    });
  }

  async function uploadStepMedia(file: File | undefined) {
    if (!file || draftContent.kind !== "media") return;
    const kind = mediaKindByType[nodeType];
    if (!kind) return;
    if (!mediaFileLooksRight(kind, file)) {
      setFeedback({ type: "error", message: mediaWrongFile(kind, t) });
      return;
    }
    setMediaUploading(true);
    setFeedback(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const response = await fetch("/api/bot/media", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, dataUrl })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(uploadFailureMessage(response.status, payload?.error, t));
      setDraftContent((current) => (current.kind === "media" ? { ...current, mediaId: payload.data.id, mediaName: payload.data.name } : current));
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : t("تعذر رفع الملف.", "Could not upload the file.") });
    } finally {
      setMediaUploading(false);
    }
  }

  async function submitNode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = nodeTitle.trim() || nodeTypeLabel(nodeType, t);
    const content = draftContent.kind === "list" ? { ...draftContent, options: draftContent.options.filter((option) => option.label.trim()) } : draftContent;
    if (content.kind === "message" && !content.text.trim()) return;
    if (content.kind === "media" && !content.mediaId) {
      setFeedback({ type: "error", message: mediaUploadFirst(mediaKindByType[nodeType] || "image", t) });
      return;
    }
    if (content.kind === "list" && !content.text.trim()) return;
    if (content.kind === "knowledgeBase" && !content.noMatchText.trim()) return;
    if (content.kind === "team" && !content.teamName.trim() && teams.length) return;
    if (content.kind === "employee" && !content.employeeName.trim() && employees.length) return;

    let nextNodes: BotNode[];
    if (editingNodeId) {
      nextNodes = nodes.map((node) => (node.id === editingNodeId ? { ...node, type: nodeType, title, content } : node));
    } else {
      const maxX = nodes.length ? Math.max(...nodes.map((node) => node.x)) : START_POSITION.x + 320 - 320;
      nextNodes = [
        ...nodes,
        { id: `local-${Date.now()}`, type: nodeType, title, content, x: maxX + 320, y: START_POSITION.y }
      ];
    }
    setNodes(nextNodes);
    setBuilderOpen(false);
    await persistNodes(nextNodes);
  }

  async function removeNode(id: string) {
    const nextNodes = pruneLinksTo(nodes.filter((node) => node.id !== id), id);
    setNodes(nextNodes);
    setBuilderOpen(false);
    await persistNodes(nextNodes);
  }

  async function moveNode(id: string, deltaX: number, deltaY: number) {
    const nextNodes = nodes.map((node) => node.id === id
      ? { ...node, x: Math.max(0, node.x + deltaX), y: Math.max(0, node.y + deltaY) }
      : node);
    setNodes(nextNodes);
    await persistNodes(nextNodes, nodes);
  }

  function handleNodePointerDown(event: ReactPointerEvent<HTMLDivElement>, node: BotNode) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      id: node.id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      origX: node.x,
      origY: node.y,
      moved: false
    };
  }

  function handleNodePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = (event.clientX - drag.startClientX) / zoom;
    const deltaY = (event.clientY - drag.startClientY) / zoom;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < DRAG_CLICK_THRESHOLD) return;
    drag.moved = true;
    const nextX = Math.max(0, drag.origX + deltaX);
    const nextY = Math.max(0, drag.origY + deltaY);
    setNodes((current) => current.map((node) => (node.id === drag.id ? { ...node, x: nextX, y: nextY } : node)));
  }

  function handleNodePointerUp(event: ReactPointerEvent<HTMLDivElement>, node: BotNode) {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (drag.moved) {
      void persistNodes(nodes);
    } else {
      openEditModal(node);
    }
  }

  function canvasPoint(clientX: number, clientY: number) {
    // Node x/y (and every drop-target hit test) are relative to
    // .bot-flow-surface's own origin, not .bot-canvas's - the canvas also
    // contains the toolbar hint text above the surface, so anchoring on the
    // canvas's rect silently added that toolbar's height as a vertical
    // offset to every connector drag, making drops land below wherever the
    // cursor actually was. The surface's rect already reflects the current
    // scroll position, so no separate scrollLeft/scrollTop math is needed.
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left) / zoom,
      y: (clientY - rect.top) / zoom
    };
  }

  function handleConnectorPointerDown(event: ReactPointerEvent<HTMLButtonElement>, nodeId: string, optionId: string | null) {
    event.stopPropagation();
    event.preventDefault();
    // Deliberately no setPointerCapture here: capturing on the dot would
    // route every subsequent move/up event to the dot itself instead of
    // letting them bubble to the canvas's handlers, which is what actually
    // tracks the draft line and resolves the drop target.
    const point = canvasPoint(event.clientX, event.clientY);
    setConnectingFrom({ nodeId, optionId, x: point.x, y: point.y });
    setDragPoint(point);
  }

  function handleCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!connectingFrom) return;
    setDragPoint(canvasPoint(event.clientX, event.clientY));
  }

  async function handleCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!connectingFrom) return;
    const drop = canvasPoint(event.clientX, event.clientY);
    const source = connectingFrom;
    setConnectingFrom(null);
    setDragPoint(null);

    const targetNode = nodes.find((node) => {
      if (node.id === source.nodeId) return false;
      return drop.x >= node.x && drop.x <= node.x + NODE_WIDTH && drop.y >= node.y && drop.y <= node.y + nodeBoxHeight(node);
    });
    if (!targetNode) return;

    const nextNodes = nodes.map((node) => {
      if (node.id !== source.nodeId) return node;
      if (source.optionId && node.content.kind === "list") {
        return { ...node, content: { ...node.content, options: node.content.options.map((option) => (option.id === source.optionId ? { ...option, next: targetNode.id } : option)) } };
      }
      if (!source.optionId && (node.content.kind === "message" || node.content.kind === "knowledgeBase" || node.content.kind === "aiReply" || node.content.kind === "catalog" || node.content.kind === "branch" || node.content.kind === "booking" || node.content.kind === "media")) {
        return { ...node, content: { ...node.content, next: targetNode.id } };
      }
      return node;
    });
    setNodes(nextNodes);
    await persistNodes(nextNodes, nodes);
  }

  function nodeBoxHeight(node: BotNode) {
    if (node.content.kind === "list") return 56 + node.content.options.length * OPTION_ROW_HEIGHT + 10;
    return NODE_HEIGHT;
  }

  const channelLabel = t(channels.find((item) => item.id === channel)?.label || "", channelLabelsEn[channel] || "");
  const edges = useMemo(() => {
    const list: Array<{ from: string; to: string; fromY: number; fromX: number }> = [];
    if (nodes[0]) list.push({ from: "start", to: nodes[0].id, fromX: START_POSITION.x + NODE_WIDTH, fromY: START_POSITION.y + 28 });
    for (const node of nodes) {
      for (const link of outgoingLinks(node)) {
        const anchor = connectorAnchors(node).find((item) => item.key === link.from);
        list.push({ from: link.from, to: link.to, fromX: anchor?.x ?? node.x + NODE_WIDTH, fromY: anchor?.y ?? node.y + 28 });
      }
    }
    return list;
  }, [nodes]);
  const canvasSize = useMemo(() => {
    const maxX = nodes.reduce((max, node) => Math.max(max, node.x + NODE_WIDTH + 60), START_POSITION.x + 420);
    const maxY = nodes.reduce((max, node) => Math.max(max, node.y + nodeBoxHeight(node) + 60), START_POSITION.y + 260);
    return { width: maxX, height: maxY };
  }, [nodes]);

  function nodeTargetPoint(id: string) {
    if (id === "start") return { x: START_POSITION.x, y: START_POSITION.y + 28 };
    const node = nodes.find((item) => item.id === id);
    return node ? { x: node.x, y: node.y + Math.min(28, nodeBoxHeight(node) / 2) } : { x: 0, y: 0 };
  }

  return (
    <section className="page-stack">
      <PageHeader
        title={t("الرد الآلي", "Auto Reply")}
        description={<>
          <p className="bot-desktop-intro">{t(
            'أنشئ روبوت محادثة يرحب بالعميل من أول رسالة، يعرض له الخيارات المناسبة، يرسل ردوداً جاهزة، ويحوّل المحادثة للفريق الصحيح عند الحاجة. اسحب أي خطوة لتحريكها، أو اضغط عليها لتعديلها. لربط خطوة بخطوة ثانية، اسحب من النقطة الصغيرة يمين الخطوة (أو يمين كل خيار بقائمة) لأي خطوة ثانية تبي تنتقل لها — بدون كتابة أي أسماء.',
            'Create a chatbot that welcomes the customer from the first message, shows them the right options, sends ready-made replies, and transfers the conversation to the right team when needed. Drag any step to move it, or click it to edit it. To link one step to another, drag from the small dot on the right of the step (or on the right of each list option) to any other step - no typing names.'
          )}</p>
          <p className="bot-mobile-intro">{t("أنشئ خطوات الرد الآلي واختر القناة، ثم راجع مسار المحادثة في المخطط.", "Create auto-reply steps, choose a channel, then review the conversation flow.")}</p>
          <details className="bot-mobile-help"><summary>{t("عرض التعليمات", "Show instructions")}</summary><p>{t("يمكنك إضافة الخطوات من المكتبة، وتعديلها أو ربطها بخطوة أخرى من قائمة الخطوات دون سحبها.", "Add steps from the library, then edit or connect them without dragging.")}</p></details>
        </>}
        actionsClassName="bot-hero-actions"
        actions={<>
          <label className="bot-toggle">
            <input type="checkbox" checked={enabled} onChange={toggleEnabled} disabled={loading} />
            <span>{enabled ? t(`الرد الآلي مفعّل (${channelLabel})`, `Auto reply enabled (${channelLabel})`) : t(`الرد الآلي متوقف (${channelLabel})`, `Auto reply disabled (${channelLabel})`)}</span>
          </label>
          <button className="btn soft" type="button" onClick={openAddModal}>＋ {t("خطوة مخصصة", "Custom step")}</button>
        </>}
      />

      <div className="bot-mobile-sections" role="tablist" aria-label={t("أقسام الرد الآلي", "Auto-reply sections")}>
        <button type="button" role="tab" aria-selected={mobilePanel === "library"} onClick={() => setMobilePanel("library")}>{t("مكتبة الخطوات", "Step library")}</button>
        <button type="button" role="tab" aria-selected={mobilePanel === "canvas"} onClick={() => setMobilePanel("canvas")}>{t("المخطط", "Diagram")}</button>
      </div>

      <div className="bot-channel-tabs">
        {channels.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`bot-channel-tab ${channel === item.id ? "active" : ""}`}
            onClick={() => setChannel(item.id)}
          >
            {t(item.label, channelLabelsEn[item.id])}
          </button>
        ))}
      </div>

      {feedback ? <p className={`bot-feedback ${feedback.type}`} role="status">{feedback.message}</p> : null}

      <div className="bot-workspace" data-mobile-panel={mobilePanel}>
        <aside className="bot-step-library">
          <div className="bot-library-head">
            <div>
              <span>{t("مكتبة جاهزة", "Ready library")}</span>
              <h2>{t("اسحب الخطوة وأفلتها", "Drag and drop a step")}</h2>
            </div>
            <small>{t("أفلتها في أي مكان داخل المخطط، أو اضغط (+) لإضافتها مباشرة.", "Drop it anywhere on the canvas, or click (+) to add it directly.")}</small>
          </div>
          <div className="bot-library-filters" role="group" aria-label={t("تصفية الخطوات", "Filter steps")}>
            {([
              ["all", t("الكل", "All")],
              ["step", t("خطوات", "Steps")],
              ["flow", t("مسارات كاملة", "Full flows")]
            ] as const).map(([value, label]) => (
              <button key={value} type="button" className={libraryFilter === value ? "active" : ""} onClick={() => setLibraryFilter(value)}>{label}</button>
            ))}
          </div>
          <div className="bot-library-list">
            {visibleReadySteps.map((item) => (
              <article
                className={`bot-library-card ${item.kind === "flow" ? "flow" : ""}`}
                draggable={!saving}
                key={item.id}
                onDragStart={(event) => startLibraryDrag(event, item)}
                onDragEnd={() => setDraggedLibraryId(null)}
              >
                <span className="bot-library-icon" aria-hidden="true"><LineIcon name={item.icon} /></span>
                <div>
                  <b>{t(item.title, readyStepTextEn[item.id]?.title || item.title)}</b>
                  <small>{t(item.description, readyStepTextEn[item.id]?.description || item.description)}</small>
                  {item.kind === "flow" ? <em>{t(`${item.nodes.length} خطوات مترابطة`, `${item.nodes.length} linked steps`)}</em> : <em>{nodeTypeLabel(item.nodes[0].type, t)}</em>}
                </div>
                <button type="button" disabled={saving} onClick={() => void insertReadyStep(item)} aria-label={t(`إضافة ${item.title}`, `Add ${readyStepTextEn[item.id]?.title || item.title}`)}>＋</button>
              </article>
            ))}
          </div>
        </aside>

      <div
        className={`bot-canvas ${draggedLibraryId ? "library-dragging" : ""}`}
        ref={canvasRef}
        dir="ltr"
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }}
        onDrop={(event) => void handleLibraryDrop(event)}
      >
        <div className="bot-toolbar" dir="auto"><b>{t(`مخطط الرد الآلي (${channelLabel})`, `Auto reply flow (${channelLabel})`)}</b><span>{t('اسحب من النقطة يمين أي خطوة لخطوة ثانية عشان تربطهم', 'Drag from the dot on the right of a step to another step to link them')}</span><div className="bot-zoom-controls"><button type="button" aria-label={t("تصغير المخطط", "Zoom out") } onClick={() => setZoom((value) => Math.max(0.6, Math.round((value - 0.2) * 10) / 10))}>−</button><button type="button" aria-label={t("تكبير المخطط", "Zoom in") } onClick={() => setZoom((value) => Math.min(1.4, Math.round((value + 0.2) * 10) / 10))}>＋</button><button type="button" aria-label={t("إعادة تمركز المخطط", "Reset diagram position") } onClick={() => { setZoom(1); canvasRef.current?.scrollTo({ left: 0, top: 0 }); }}>⌖</button></div></div>
        <div className="bot-flow-surface" ref={surfaceRef} style={{ width: canvasSize.width, height: canvasSize.height, zoom }}>
          <svg className="bot-flow-edges" width={canvasSize.width} height={canvasSize.height}>
            <defs>
              <marker id="botArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" className="bot-flow-arrowhead" />
              </marker>
            </defs>
            {edges.map((edge) => {
              const to = nodeTargetPoint(edge.to);
              const midX = (edge.fromX + to.x) / 2;
              return (
                <path
                  key={`${edge.from}-${edge.to}`}
                  d={`M ${edge.fromX} ${edge.fromY} C ${midX} ${edge.fromY}, ${midX} ${to.y}, ${to.x} ${to.y}`}
                  fill="none"
                  markerEnd="url(#botArrow)"
                />
              );
            })}
            {connectingFrom && dragPoint ? (
              <path
                className="bot-flow-edge-draft"
                d={`M ${connectingFrom.x} ${connectingFrom.y} L ${dragPoint.x} ${dragPoint.y}`}
                fill="none"
              />
            ) : null}
          </svg>

          <div className="bot-node start bot-flow-node" style={{ left: START_POSITION.x, top: START_POSITION.y, width: NODE_WIDTH }} dir="auto">
            <b>{t("البداية", "Start")}</b>
            <small>{t(`عند وصول رسالة جديدة على ${channelLabel}`, `When a new message arrives on ${channelLabel}`)}</small>
          </div>

          {nodes.map((node) => (
            <div
              className={`bot-node bot-flow-node ${LIST_NODE_TYPES.has(node.type) ? "menu-node" : TERMINAL_NODE_TYPES.has(node.type) ? "terminal-node" : "reply"}`}
              key={node.id}
              dir="auto"
              style={{ left: node.x, top: node.y, width: NODE_WIDTH }}
              onPointerDown={(event) => handleNodePointerDown(event, node)}
              onPointerMove={handleNodePointerMove}
              onPointerUp={(event) => handleNodePointerUp(event, node)}
            >
              <b>{node.title}</b>
              {node.content.kind === "message" ? <small>{node.content.text}</small> : null}
              {node.content.kind === "close" ? <small>{node.content.text || t("(بدون رسالة إغلاق)", "(no closing message)")}</small> : null}
              {node.content.kind === "team" ? <small>{node.content.teamName || t("لم يُحدد فريق", "No team chosen")}</small> : null}
              {node.content.kind === "employee" ? <small>{(() => { const name = node.content.employeeName; const other = otherStaff.find((row) => `ws:${row.employeeId}` === name); return other ? `${other.name} — ${other.projectName}` : name.startsWith("ws:") ? t("موظف في مساحة عمل أخرى", "Employee of another workspace") : name; })() || t("لم يُحدد موظف", "No employee chosen")}</small> : null}
              {node.content.kind === "knowledgeBase" ? <small>{t("يرد من قاعدة المعرفة حسب رسالة العميل", "Replies from the Knowledge Base based on the customer's message")}</small> : null}
              {node.content.kind === "media" ? <small>{node.content.mediaName ? <><LineIcon name="attach" /> {node.content.mediaName}</> : t("لم يُرفع ملف بعد", "No file uploaded yet")}{node.content.caption ? ` — ${node.content.caption}` : ""}</small> : null}
              {node.content.kind === "branch" ? <small>{node.content.text || t("يطلب موقع العميل ويرسل له أقرب فرع", "Asks for the customer's location and sends the nearest branch")}</small> : null}
              {node.content.kind === "booking" ? <small>{node.content.text || t("يحجز العميل موعده: التخصص والطبيب واليوم والوقت", "The customer books: specialty, doctor, day and time")}</small> : null}
              {node.content.kind === "catalog" ? <small>{node.content.text || t("يعرض منتجات الكتالوج ويتيح الشراء من الواتساب", "Shows the catalog products and lets customers buy in chat")}</small> : null}
              {node.content.kind === "aiReply" ? <small>{t("يرد تلقائيًا بالذكاء الاصطناعي على كل رسالة، بدون مراجعة موظف", "Automatically replies with AI to every message, no agent review needed")}</small> : null}
              {node.content.kind === "message" || node.content.kind === "knowledgeBase" || node.content.kind === "aiReply" || node.content.kind === "catalog" || node.content.kind === "branch" || node.content.kind === "booking" || node.content.kind === "media" ? (
                <button
                  className={`bot-connector ${node.content.next ? "linked" : ""}`}
                  type="button"
                  aria-label={t("اسحب للربط بخطوة ثانية", "Drag to link to another step")}
                  onPointerDown={(event) => handleConnectorPointerDown(event, node.id, null)}
                />
              ) : null}
              {node.content.kind === "list" ? (
                <ul className="bot-node-options">
                  {node.content.options.map((option) => (
                    <li key={option.id}>
                      <span>{option.label || t("(بدون نص)", "(no text)")}</span>
                      <button
                        className={`bot-connector ${option.next ? "linked" : ""}`}
                        type="button"
                        aria-label={t("اسحب للربط بخطوة ثانية", "Drag to link to another step")}
                        onPointerDown={(event) => handleConnectorPointerDown(event, node.id, option.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}

          {!loading && !nodes.length ? (
            <div className="bot-node reply bot-flow-node" style={{ left: START_POSITION.x + 320, top: START_POSITION.y, width: NODE_WIDTH }} dir="auto">
              <b>{t("لا توجد خطوات بعد", "No steps yet")}</b>
              <small>{t('اضغط "إضافة خطوة" لإنشاء أول خطوة في الرد الآلي.', 'Click "Add step" to create the first step in the auto reply.')}</small>
            </div>
          ) : null}
        </div>
      </div>
      <div className="bot-mobile-node-list">
        <h2>{t("الخطوات الحالية", "Current steps")}</h2>
        {nodes.length ? nodes.map((node) => <button key={node.id} type="button" onClick={() => openEditModal(node)}><span>{node.title}</span><span>{t("تعديل وربط ونقل", "Edit, connect and move")}</span></button>) : <p>{t("لا توجد خطوات بعد. اختر خطوة من المكتبة للبدء.", "No steps yet. Choose one from the library to begin.")}</p>}
      </div>
      </div>

      {builderOpen ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setBuilderOpen(false)}>
          <div className="account-modal form-modal bot-builder-modal" role="dialog" aria-modal="true" aria-label={t("إدارة خطوات الرد الآلي", "Manage auto reply steps")} onClick={(event) => event.stopPropagation()}>
            <header className="modal-head">
              <button className="icon-btn icon-btn-close" type="button" aria-label={t("إغلاق", "Close")} onClick={() => setBuilderOpen(false)}>×</button>
              <h2>{editingNodeId ? t(`تعديل خطوة — ${channelLabel}`, `Edit step — ${channelLabel}`) : t(`إضافة خطوة — ${channelLabel}`, `Add step — ${channelLabel}`)}</h2>
            </header>
            <div className="account-modal-body">
              <form id="bot-step-form" className="form-grid" onSubmit={submitNode}>
                <div className="split-fields">
                  <label>
                    <span>{t("نوع الخطوة", "Step type")}</span>
                    <CustomSelect
                      value={nodeType}
                      onChange={changeNodeType}
                      options={nodeTypes.filter((type) => nodeType === type || ((type !== "حجز موعد" || clinic.enabled) && isBotStepOffered(access, type))).map((type) => ({ value: type, label: nodeTypeLabel(type, t) }))}
                    />
                  </label>
                  <label>
                    <span>{t("اسم الخطوة (يظهر على المخطط فقط)", "Step name (shown on the diagram only)")}</span>
                    <input value={nodeTitle} onChange={(event) => setNodeTitle(event.target.value)} placeholder={t("مثال: ترحيب أولي", "Example: initial welcome")} />
                  </label>
                </div>

                {draftContent.kind === "message" ? (
                  <label>
                    <span>{t("نص الرسالة (يظهر للعميل)", "Message text (shown to the customer)")}</span>
                    <textarea
                      value={draftContent.text}
                      onChange={(event) => setDraftContent({ kind: "message", next: draftContent.next, text: event.target.value })}
                      placeholder={nodeType === "تتبع الطلب" ? t("مثال: ما لقينا طلبات لك. تقدر تتصفح منتجاتنا", "Example: We found no orders for you. Feel free to browse our products") : t("اكتب الرسالة التي ستُرسل للعميل", "Write the message that will be sent to the customer")}
                      rows={4}
                      required
                    />
                    {nodeType === "تتبع الطلب" ? <small className="field-hint">{t("يرسل للعميل حالة طلباته (قيد التجهيز، تم الشحن، رقم الشحنة…). إذا كان متجرك في سلة مربوطًا: يرسل حالة طلباته من سلة، وإن لم يجدها بجواله يطلب رقم الطلب ويرد بحالته. هذا النص يُرسل فقط إن لم يكن له أي طلب ولا متجر مربوط.", "Sends the customer the status of their orders (preparing, shipped, tracking number…). With a connected Salla store it sends their Salla orders, or asks for the order number and replies with its status. This text is only sent when they have no orders and no store is connected.")}</small> : null}
                  </label>
                ) : null}

                {draftContent.kind === "media" ? (
                  <>
                    <label>
                      <span>{mediaLimitHint(mediaKindByType[nodeType] || "image", t)}</span>
                      <span className="btn soft bot-media-pick" style={{ justifyContent: "center", cursor: "pointer" }}>
                        <input
                          type="file"
                          hidden
                          accept={mediaAccept[mediaKindByType[nodeType] || "image"]}
                          onChange={(event) => { void uploadStepMedia(event.target.files?.[0]); event.target.value = ""; }}
                        />
                        {mediaUploading
                          ? t("جارٍ الرفع...", "Uploading...")
                          : draftContent.mediaId
                            ? `✓ ${draftContent.mediaName || t("تم الرفع", "Uploaded")} — ${t("اضغط للتغيير", "tap to change")}`
                            : mediaChoose(mediaKindByType[nodeType] || "image", t)}
                      </span>
                    </label>
                    <label>
                      <span>{t("نص يظهر مع الملف (اختياري)", "Caption (optional)")}</span>
                      <textarea
                        value={draftContent.caption}
                        maxLength={1024}
                        onChange={(event) => setDraftContent({ ...draftContent, caption: event.target.value })}
                        placeholder={t("مثال: هذا عرض هذا الأسبوع", "Example: This week's offer")}
                        rows={3}
                      />
                    </label>
                  </>
                ) : null}

                {draftContent.kind === "close" ? (
                  <label>
                    <span>{t("رسالة الإغلاق (اختياري)", "Closing message (optional)")}</span>
                    <textarea
                      value={draftContent.text}
                      onChange={(event) => setDraftContent({ kind: "close", text: event.target.value })}
                      placeholder={t("مثال: شكرًا لتواصلك معنا", "Example: Thanks for reaching out")}
                      rows={3}
                    />
                  </label>
                ) : null}

                {draftContent.kind === "knowledgeBase" ? (
                  <label>
                    <span>{t("رسالة عند عدم إيجاد إجابة مناسبة", "Message when no good answer is found")}</span>
                    <textarea
                      value={draftContent.noMatchText}
                      onChange={(event) => setDraftContent({ kind: "knowledgeBase", next: draftContent.next, noMatchText: event.target.value })}
                      placeholder={t("مثال: ما لقيت إجابة لسؤالك، بحولك لأحد الموظفين", "Example: I couldn't find an answer to your question, connecting you with a team member")}
                      rows={3}
                      required
                    />
                    <small className="field-hint">{t("يبحث في قاعدة المعرفة عن أقرب إجابة لرسالة العميل. أضف الأسئلة والأجوبة من صفحة \"قاعدة المعرفة\".", "Searches the Knowledge Base for the closest answer to the customer's message. Add questions and answers from the \"Knowledge Base\" page.")}</small>
                  </label>
                ) : null}

                {draftContent.kind === "branch" ? (
                  <label>
                    <span>{t("رسالة طلب الموقع (اختياري)", "Location request message (optional)")}</span>
                    <textarea
                      value={draftContent.text}
                      onChange={(event) => setDraftContent({ kind: "branch", next: draftContent.next, text: event.target.value })}
                      placeholder={t("مثال: لنرسل لك أقرب فرع، شاركنا موقعك الحالي", "Example: To send you the nearest branch, please share your location")}
                      rows={3}
                    />
                    <small className="field-hint">{t("يرسل للعميل زر «مشاركة الموقع» على واتساب، وعند مشاركته يرد بأقرب فرع (الاسم والعنوان والمسافة والخريطة). أضف فروعك من صفحة «الفروع». القنوات الأخرى تحصل على قائمة بكل الفروع.", "Sends the customer WhatsApp's \"share location\" button, then replies with the nearest branch (name, address, distance, map). Add branches on the \"Branches\" page. Other channels get a list of all branches.")}</small>
                  </label>
                ) : null}

                {draftContent.kind === "booking" ? (
                  <label>
                    <span>{t("رسالة تمهيدية (اختياري)", "Intro message (optional)")}</span>
                    <textarea
                      value={draftContent.text}
                      onChange={(event) => setDraftContent({ kind: "booking", next: draftContent.next, text: event.target.value })}
                      placeholder={t("مثال: أهلًا بك، لنحجز موعدك", "Example: Hi, let's book your appointment")}
                      rows={3}
                    />
                    <small className="field-hint">{t("يختار العميل التخصص والطبيب واليوم والوقت من قوائم واتساب، ولا يظهر له إلا المتاح. أضف الأطباء من «المراجعون والمواعيد». بعد الحجز تنتقل المحادثة للخطوة المربوطة.", "The customer picks specialty, doctor, day and time from WhatsApp lists, seeing only free times. Add doctors under Patients and appointments. After booking, the linked step runs.")}</small>
                  </label>
                ) : null}

                {draftContent.kind === "catalog" ? (
                  <label>
                    <span>{t("رسالة تمهيدية (اختياري)", "Intro message (optional)")}</span>
                    <textarea
                      value={draftContent.text}
                      onChange={(event) => setDraftContent({ kind: "catalog", next: draftContent.next, text: event.target.value })}
                      placeholder={t("مثال: تفضل منتجاتنا، اختر ما يعجبك", "Example: Here are our products, pick what you like")}
                      rows={3}
                    />
                    <small className="field-hint">{t("يرسل للعميل قائمة بمنتجات الكتالوج النشطة، وعند اختياره منتجًا يعرض التفاصيل مع زر الشراء. الربط بخطوة تالية يُستخدم عند طلب العميل التحدث مع موظف أو عند عدم وجود منتجات. أضف المنتجات من صفحة \"الكتالوج\".", "Sends the customer a list of active catalog products; picking one shows details with a buy button. The linked next step is used when the customer asks for an agent or there are no products. Add products from the \"Catalog\" page.")}</small>
                  </label>
                ) : null}

                {draftContent.kind === "aiReply" ? (
                  <small className="field-hint">{t("يرد على العميل بالذكاء الاصطناعي حسب إعدادات \"مساعد AI\" (الأسلوب والصلاحيات والحدود اليومية)، بدون أي مراجعة بشرية قبل الإرسال. يعمل بمفتاح API الخاص بحسابك فقط (المساعد المُدار من Linkly للموظفين فقط). ويجيب من قاعدة المعرفة فقط، وإن لم يجد إجابة يمرّر المحادثة للخطوة التالية. اربط خطوة تالية (مثل تحويل لموظف) تُستخدم عندما يتعذر الرد (معطّل أو تجاوز الحد أو لا إجابة).", "Replies to the customer with AI per the \"AI Copilot\" settings (style, key, daily limits) - no human review before sending. It runs only with your own API key (the Linkly-managed assistant is for employees only) and answers from the knowledge base only; if nothing matches, the chat goes to the next step. Link a next step (e.g. transfer to an employee) used when the AI can't reply (disabled, over its limit or no answer).")}</small>
                ) : null}

                {(draftContent.kind === "message" || draftContent.kind === "knowledgeBase" || draftContent.kind === "aiReply" || draftContent.kind === "catalog" || draftContent.kind === "branch" || draftContent.kind === "booking" || draftContent.kind === "media") ? (
                  <label>
                    <span>{t("ربط بخطوة", "Connect to step")}</span>
                    <CustomSelect value={draftContent.next || ""} onChange={(value) => setDraftContent({ ...draftContent, next: value || null })} options={[{ value: "", label: t("بدون ربط", "No connection") }, ...nodes.filter((node) => node.id !== editingNodeId).map((node) => ({ value: node.id, label: node.title }))]} />
                  </label>
                ) : null}

                {draftContent.kind === "team" ? (
                  <label>
                    <span>{t("الفريق", "Team")}</span>
                    {teams.length ? (
                      <CustomSelect
                        value={draftContent.teamName}
                        onChange={(value) => setDraftContent({ kind: "team", teamName: value })}
                        options={teams.map((team) => ({ value: team.name, label: team.name }))}
                        placeholder={t("اختر فريق", "Choose a team")}
                      />
                    ) : (
                      <p className="muted-copy">{t("ما فيه فرق منشأة بعد. أنشئ فريق أولاً من صفحة الفرق.", "No teams created yet. Create a team first from the Teams page.")}</p>
                    )}
                  </label>
                ) : null}

                {draftContent.kind === "employee" ? (
                  <label>
                    <span>{t("الموظف", "Employee")}</span>
                    {employees.length ? (
                      <CustomSelect
                        value={draftContent.employeeName}
                        onChange={(value) => setDraftContent({ kind: "employee", employeeName: value })}
                        options={[
                          ...employees.map((employee) => ({ value: employee.name, label: employee.name })),
                          // Multi-project accounts: an employee of another project ("ws:<employee id>").
                          ...otherStaff.map((row) => ({ value: `ws:${row.employeeId}`, label: `${row.name} — ${row.projectName}` }))
                        ]}
                        placeholder={t("اختر موظف", "Choose an employee")}
                      />
                    ) : (
                      <p className="muted-copy">{t("ما فيه موظفين مضافين بعد. أضف موظف أولاً من صفحة الموظفين.", "No employees added yet. Add an employee first from the Employees page.")}</p>
                    )}
                  </label>
                ) : null}

                {draftContent.kind === "list" ? (
                  <>
                    <label>
                      <span>{t("السؤال أو الرسالة (يظهر للعميل)", "Question or message (shown to the customer)")}</span>
                      <textarea
                        value={draftContent.text}
                        onChange={(event) => setDraftContent({ ...draftContent, text: event.target.value })}
                        placeholder={t("مثال: كيف نقدر نساعدك؟", "Example: How can we help you?")}
                        rows={2}
                        required
                      />
                    </label>
                    <label>
                      <span>{t("الخيارات", "Options")}</span>
                      <div className="bot-option-editor">
                        {draftContent.options.map((option, index) => (
                          <div
                            className={`bot-option-editor-row ${dragOptionId === option.id ? "dragging" : ""} ${dragOverOptionId === option.id && dragOptionId !== option.id ? "drop-target" : ""}`}
                            key={option.id}
                            onDragOver={(event) => { if (dragOptionId) { event.preventDefault(); setDragOverOptionId(option.id); } }}
                            onDrop={(event) => {
                              event.preventDefault();
                              const from = draftContent.options.findIndex((item) => item.id === dragOptionId);
                              const to = draftContent.options.findIndex((item) => item.id === option.id);
                              setDragOptionId("");
                              setDragOverOptionId("");
                              if (from < 0 || to < 0 || from === to) return;
                              const options = [...draftContent.options];
                              const [moved] = options.splice(from, 1);
                              options.splice(to, 0, moved);
                              setDraftContent({ ...draftContent, options });
                            }}
                          >
                            <span
                              className="option-drag-handle"
                              draggable
                              role="img"
                              aria-label={t("اسحب لتغيير ترتيب الخيار", "Drag to reorder the option")}
                              title={t("اسحب لتغيير الترتيب", "Drag to reorder")}
                              onDragStart={(event) => { event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", option.id); setDragOptionId(option.id); }}
                              onDragEnd={() => { setDragOptionId(""); setDragOverOptionId(""); }}
                            >
                              ⋮⋮
                            </span>
                            <input
                              value={option.label}
                              onChange={(event) => {
                                const options = draftContent.options.map((item) => (item.id === option.id ? { ...item, label: event.target.value } : item));
                                setDraftContent({ ...draftContent, options });
                              }}
                              placeholder={t(`الخيار ${index + 1}`, `Option ${index + 1}`)}
                            />
                            <CustomSelect ariaLabel={t(`ربط الخيار ${index + 1} بخطوة`, `Connect option ${index + 1} to step`)} value={option.next || ""} onChange={(value) => setDraftContent({ ...draftContent, options: draftContent.options.map((item) => item.id === option.id ? { ...item, next: value || null } : item) })} options={[{ value: "", label: t("بدون ربط", "No connection") }, ...nodes.filter((node) => node.id !== editingNodeId).map((node) => ({ value: node.id, label: node.title }))]} />
                            <span className="option-move-buttons">
                              <button
                                type="button"
                                className="icon-btn"
                                aria-label={t(`نقل الخيار ${index + 1} للأعلى`, `Move option ${index + 1} up`)}
                                disabled={index === 0}
                                onClick={() => {
                                  const options = [...draftContent.options];
                                  [options[index - 1], options[index]] = [options[index], options[index - 1]];
                                  setDraftContent({ ...draftContent, options });
                                }}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                aria-label={t(`نقل الخيار ${index + 1} للأسفل`, `Move option ${index + 1} down`)}
                                disabled={index === draftContent.options.length - 1}
                                onClick={() => {
                                  const options = [...draftContent.options];
                                  [options[index + 1], options[index]] = [options[index], options[index + 1]];
                                  setDraftContent({ ...draftContent, options });
                                }}
                              >
                                ↓
                              </button>
                            </span>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={t("حذف الخيار", "Remove option")}
                              onClick={() => setDraftContent({ ...draftContent, options: draftContent.options.filter((item) => item.id !== option.id) })}
                            >
                              ×
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          className="btn soft"
                          onClick={() => setDraftContent({ ...draftContent, options: [...draftContent.options, { id: crypto.randomUUID(), label: "", next: null }] })}
                        >
                          ＋ {t("إضافة خيار", "Add option")}
                        </button>
                      </div>
                      <small className="field-hint">{t("اختر الخطوة التالية لكل خيار، أو اربطها بالسحب من المخطط.", "Choose the next step for each option, or connect it by dragging on the diagram.")}</small>
                    </label>
                    <label className="automation-switch">
                      <input type="checkbox" checked={Boolean(draftContent.navOptions)} onChange={(event) => setDraftContent({ ...draftContent, navOptions: event.target.checked })} />
                      <span>{t("إضافة خياري «رجوع» و«القائمة الرئيسية»", "Add \"Back\" and \"Main menu\" options")}</span>
                    </label>
                    <small className="field-hint">{t("يضيف للعميل خيارين في هذه القائمة، ويظهران له أيضًا بعد أي رد يصله منها ليرجع للقائمة السابقة أو الأولى. القائمة الأولى في المحادثة لا يظهر فيها الخياران.", "Adds two options to this menu, and shows them again after any answer from it so the customer can go back to the previous or first menu. The first menu of a conversation doesn't show them.")}</small>
                  </>
                ) : null}

                {editingNodeId ? <div className="bot-move-controls" role="group" aria-label={t("نقل الخطوة", "Move step")}>
                  <span>{t("نقل الخطوة", "Move step")}</span>
                  <button type="button" onClick={() => void moveNode(editingNodeId, -80, 0)} disabled={saving} aria-label={t("نقل لليسار", "Move left")}>←</button>
                  <button type="button" onClick={() => void moveNode(editingNodeId, 80, 0)} disabled={saving} aria-label={t("نقل لليمين", "Move right")}>→</button>
                  <button type="button" onClick={() => void moveNode(editingNodeId, 0, -80)} disabled={saving} aria-label={t("نقل لأعلى", "Move up")}>↑</button>
                  <button type="button" onClick={() => void moveNode(editingNodeId, 0, 80)} disabled={saving} aria-label={t("نقل لأسفل", "Move down")}>↓</button>
                </div> : null}

                <div className="split-fields">
                  <button className="btn primary" type="submit" disabled={saving}>
                    {editingNodeId ? t("حفظ التعديل", "Save changes") : `＋ ${t("إضافة خطوة", "Add step")}`}
                  </button>
                  {editingNodeId ? (
                    <button className="btn danger" type="button" disabled={saving} onClick={() => removeNode(editingNodeId)}>
                      {t("حذف الخطوة", "Delete step")}
                    </button>
                  ) : null}
                </div>
              </form>
            </div>
            <footer className="modal-foot">
              <button className="btn soft close-red" type="button" onClick={() => setBuilderOpen(false)}>{t("إغلاق", "Close")}</button>
              <button className="btn primary bot-mobile-save" type="submit" form="bot-step-form" disabled={saving}>{editingNodeId ? t("حفظ التعديل", "Save changes") : t("إضافة خطوة", "Add step")}</button>
            </footer>
          </div>
        </div>
      ) : null}
    </section>
  );
}
