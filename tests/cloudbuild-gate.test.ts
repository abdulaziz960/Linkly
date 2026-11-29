import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The release runs the unit suite as parallel shards. A shard that is missing, or one the push does not wait for, would
// let untested code reach the live site while the build still reports success.
describe("release gate (cloudbuild.yaml)", () => {
  const config = readFileSync(join(process.cwd(), "cloudbuild.yaml"), "utf-8");

  it("runs every test shard and pushes the image only after all checks", () => {
    const shards = [...config.matchAll(/--shard=(\d+)\/(\d+)/g)];
    const total = Number(shards[0]?.[2]);
    expect(shards.map((shard) => Number(shard[1]))).toEqual(Array.from({ length: total }, (_, index) => index + 1));
    expect(shards.every((shard) => Number(shard[2]) === total)).toBe(true);

    const pushWaitsFor = config.match(/- id: push-image[\s\S]*?waitFor: (\[.*\])/)?.[1];
    expect(JSON.parse(pushWaitsFor ?? "[]")).toEqual(["build-image", "lint-typecheck", ...shards.map((shard) => `test-${shard[1]}`)]);
  });

  // Off until the production migration history is repaired: turning it on is a deliberate change.
  it("skips the migrate step, before touching the database, unless _RUN_MIGRATIONS is true", () => {
    expect(config).toContain('_RUN_MIGRATIONS: "false"');
    const migrate = config.match(/- id: migrate[\s\S]*?(?=\r?\n  - id: )/)?.[0] ?? "";
    expect(migrate).toContain('if [ "$_RUN_MIGRATIONS" != "true" ]');
    expect(migrate.indexOf("exit 0")).toBeLessThan(migrate.indexOf("cloud-sql-proxy"));
  });

  // Users must never reach code whose migrations have not run, or a revision that has not passed its health check.
  it("migrates, deploys with no traffic, then promotes only after the health check", () => {
    const waitsFor = (id: string) => JSON.parse(config.match(new RegExp(`- id: ${id}\\r?\\n[\\s\\S]*?waitFor: (\\[.*\\])`))?.[1] ?? "[]");
    expect(waitsFor("migrate")).toEqual(["push-image"]);
    expect(waitsFor("deploy")).toEqual(["migrate"]);
    expect(waitsFor("promote")).toEqual(["deploy"]);

    const deploy = config.match(/- id: deploy[\s\S]*?(?=\r?\n  - id: )/)?.[0] ?? "";
    expect(deploy).toContain('"--no-traffic"');
    expect(deploy).toContain('"--revision-suffix=$BUILD_ID"');

    const promote = config.match(/- id: promote[\s\S]*?(?=\r?\nimages:)/)?.[0] ?? "";
    expect(promote.indexOf("/api/health")).toBeGreaterThan(-1);
    expect(promote.indexOf("/api/health")).toBeLessThan(promote.indexOf("update-traffic"));
    expect(promote).toContain('--to-revisions="linkly-$BUILD_ID=100"');
  });
});
