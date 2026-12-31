import { PrismaClient } from "@prisma/client";

const isProduction = process.env.NODE_ENV === "production";

if (!process.env.DATABASE_URL) {
  if (isProduction) {
    throw new Error("DATABASE_URL is required in production. Configure a persistent database for Linkly before deploying.");
  }

  process.env.DATABASE_URL = "file:./dev.db";
}

if (process.env.DATABASE_URL?.startsWith("postgres")) {
  const databaseUrl = new URL(process.env.DATABASE_URL);
  if (!databaseUrl.searchParams.has("connect_timeout")) {
    databaseUrl.searchParams.set("connect_timeout", "20");
  }
  if (!databaseUrl.searchParams.has("pool_timeout")) {
    databaseUrl.searchParams.set("pool_timeout", "20");
  }
  // Cap the pool per instance. Uncapped, each Cloud Run instance opened ~12
  // connections; four instances exhausted the Cloud SQL instance (max ~50 on
  // 1.7 GB, some reserved for admins) and every query failed with P2037 "too
  // many connections" (2026-10-21). 4 per instance (the client below
  // is shared by the whole process) x maxScale 10 stays under it. DB_CONNECTION_LIMIT overrides.
  if (!databaseUrl.searchParams.has("connection_limit")) {
    databaseUrl.searchParams.set("connection_limit", process.env.DB_CONNECTION_LIMIT || "4");
  }
  process.env.DATABASE_URL = databaseUrl.toString();

  // Outside production the app seeds demo fixtures and runs broad schema
  // repair on start-up. Refuse to do that to the production database when it
  // is reachable through the local Cloud SQL proxy (`npm run db:proxy`) or
  // its public IP - e.g. because a production DATABASE_URL was exported in
  // the same terminal that then ran `npm run dev`.
  if (!isProduction && process.env.LINKLY_ALLOW_PRODUCTION_DATABASE !== "1") {
    const hostname = databaseUrl.hostname.replace(/^\[|\]$/g, "");
    const loopback = ["127.0.0.1", "localhost", "::1"].includes(hostname);
    const proxyPort = process.env.DB_PROXY_PORT || "6543";
    const socketHost = databaseUrl.searchParams.get("host") || "";
    const safeDecode = (value: string) => {
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    };
    const user = safeDecode(databaseUrl.username);
    const database = safeDecode(databaseUrl.pathname.replace(/^\//, ""));
    const looksLikeProduction =
      // written by `npm run db:env`, whatever port the proxy uses
      databaseUrl.searchParams.get("application_name") === "linkly-db-scripts" ||
      (loopback && databaseUrl.port === proxyPort) ||
      // production credentials through a tunnel on any local port
      (loopback && user === "linkly_app" && database === "linkly") ||
      hostname === "35.252.45.183" ||
      socketHost.includes("linkly-prod");
    if (looksLikeProduction) {
      throw new Error(
        "Refusing to start against the production database outside production. Use a local DATABASE_URL for development; production access is only for the npm run db:* commands (docs/database-access.md)."
      );
    }
  }
}

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"]
  });

// One client per server process, in production too. The production build puts a copy of this file in the start-up hook, in the
// pages and in the API routes; with a client in each copy an instance opened 3 x connection_limit connections, and four busy
// instances used up the database's ~47 slots: the public pages answered 500 for 15 minutes (2026-12-31).
globalForPrisma.prisma = prisma;
