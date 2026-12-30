import { readFileSync } from "fs";
import { expect, it } from "vitest";

it("the server image downloads the voice converter, which npm ci --ignore-scripts skips", () => {
  const docker = readFileSync("Dockerfile", "utf8");
  const install = docker.indexOf("RUN npm ci --ignore-scripts");
  const converter = docker.indexOf("RUN node node_modules/ffmpeg-static/install.js");
  expect(install).toBeGreaterThan(-1);
  expect(converter).toBeGreaterThan(install);
  expect(converter).toBeLessThan(docker.indexOf("AS builder"));
});
