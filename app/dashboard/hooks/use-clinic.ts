"use client";

import { useEffect, useState } from "react";
import { setClinicStageWording } from "../stage-labels";

export type ClinicAccess = { loaded: boolean; enabled: boolean; bookingDays: number; owner: boolean; medical: boolean; canSwitch: boolean };
const OFF: ClinicAccess = { loaded: false, enabled: false, bookingDays: 14, owner: false, medical: false, canSwitch: false };
const CHANGED = "linkly:clinic-changed";

let pending: Promise<ClinicAccess> | null = null;
function load(): Promise<ClinicAccess> {
  pending ??= fetch("/api/clinic/settings", { cache: "no-store" })
    .then(async (response) => {
      const body = (await response.json().catch(() => null)) as { ok?: boolean; data?: { settings: { enabled: boolean; bookingDays: number }; owner: boolean; medical: boolean; canSwitch?: boolean } } | null;
      if (!body?.ok || !body.data) {
        pending = null;
        return { ...OFF, loaded: true };
      }
      setClinicStageWording(body.data.settings.enabled);
      return { loaded: true, enabled: body.data.settings.enabled, bookingDays: body.data.settings.bookingDays, owner: body.data.owner, medical: body.data.medical, canSwitch: body.data.canSwitch === true };
    })
    .catch(() => {
      pending = null;
      return { ...OFF, loaded: true };
    });
  return pending;
}

/** Call after changing the clinic settings: every open part of the page reads them again. */
export function clinicSettingsChanged() {
  pending = null;
  window.dispatchEvent(new Event(CHANGED));
}

/** Whether this workspace is a clinic, and what the signed-in person may do in it. */
export function useClinic(wanted = true): ClinicAccess {
  const [access, setAccess] = useState<ClinicAccess>(OFF);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    const read = () => void load().then((next) => { if (alive) setAccess(next); });
    read();
    window.addEventListener(CHANGED, read);
    return () => {
      alive = false;
      window.removeEventListener(CHANGED, read);
    };
  }, [wanted]);
  return access;
}
