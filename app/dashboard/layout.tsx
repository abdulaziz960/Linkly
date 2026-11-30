import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import ServiceWorkerRefresh from "./components/ServiceWorkerRefresh";
import { getCurrentUser } from "../../lib/auth";

// Scopes the installable-app identity (see public/manifest.json) to the
// dashboard subtree only - the marketing site under app/layout.tsx isn't
// meant to be "installed" as its own app.
export const metadata: Metadata = {
  manifest: "/manifest.json"
};

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  // A team member who may not open Linkly's workspace stays in the admin panel (lib/auth.ts enforces it for the data too).
  if ((await getCurrentUser({ allowExpired: true }))?.workspaceRestricted) redirect("/linkly-admin007");
  return <>{children}<ServiceWorkerRefresh /></>;
}
