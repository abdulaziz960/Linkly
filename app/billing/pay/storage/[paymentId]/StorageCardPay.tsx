"use client";

import { useEffect, useRef, useState } from "react";
import MoyasarPayForm from "../../[paymentId]/MoyasarPayForm";

type Props = { paymentId: string; amountHalalas: number; description: string; publishableKey: string; statementDescriptor: string; returnedPaymentId: string };

const FAILED = "لم تتم الموافقة على الدفعة من جهة البنك. تحققوا من بيانات البطاقة أو استخدموا بطاقة أخرى.";

/** The card form of a storage purchase. A card that needs the bank's own check comes back here with the gateway's payment id. */
export default function StorageCardPay({ paymentId, amountHalalas, description, publishableKey, statementDescriptor, returnedPaymentId }: Props) {
  const path = `/billing/pay/storage/${encodeURIComponent(paymentId)}`;
  const confirmUrl = "/api/billing/storage/confirm";
  const [state, setState] = useState<"checking" | "form">(returnedPaymentId ? "checking" : "form");
  const [error, setError] = useState("");
  const asked = useRef(false);

  useEffect(() => {
    if (!returnedPaymentId || asked.current) return;
    asked.current = true;
    (async () => {
      try {
        const response = await fetch(confirmUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paymentId, moyasarPaymentId: returnedPaymentId }) });
        const payload = await response.json().catch(() => null) as { outcome?: string; error?: string } | null;
        if (response.ok && payload?.outcome === "completed") { window.location.replace("/billing/storage?bought=1"); return; }
        setError(payload?.error || FAILED);
      } catch {
        setError("تعذر الاتصال للتحقق من الدفعة. حدّثوا الصفحة.");
      }
      setState("form");
    })();
  }, [returnedPaymentId, paymentId]);

  if (state === "checking") return <p role="status">جارٍ التحقق من الدفعة…</p>;
  return (
    <>
      {error ? <p className="billing-error" role="alert">{error}</p> : null}
      <MoyasarPayForm paymentId={paymentId} amountHalalas={amountHalalas} description={description} publishableKey={publishableKey} statementDescriptor={statementDescriptor} kind="campaign_topup" confirmUrl={confirmUrl} returnPath={path} />
    </>
  );
}
