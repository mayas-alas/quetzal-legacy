// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import assert from "node:assert/strict";
import test from "node:test";
import { evaluateHost } from "../src/host.mjs";

const host = {
  platform: "linux",
  arch: "x64",
  nodeVersion: "24.12.0",
  docker: "28.0.0",
  compose: "2.35.0",
  fuse: true,
  ui: "127.0.0.1",
};

test("acepta un host Linux x86-64 con Docker, Compose y fuse", () => {
  assert.equal(evaluateHost(host).ok, true);
});

test("rechaza plataforma, arquitectura, Node, Docker, Compose o fuse", () => {
  for (const patch of [
    { platform: "win32" },
    { arch: "arm64" },
    { nodeVersion: "22.0.0" },
    { docker: null },
    { compose: null },
    { fuse: false },
  ]) {
    assert.equal(evaluateHost({ ...host, ...patch }).ok, false);
  }
});

test("la resolución de la UI es una advertencia, no un requisito", () => {
  const report = evaluateHost({ ...host, ui: null });
  assert.equal(report.ok, true);
  assert.equal(report.checks.find(check => check.name === "ui").optional, true);
  assert.match(report.checks.find(check => check.name === "ui").detail, /127\.0\.0\.1:8006/);
});
