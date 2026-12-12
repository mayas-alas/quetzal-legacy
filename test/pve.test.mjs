// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import assert from "node:assert/strict";
import test from "node:test";
import { clusterIsReady, clusterView, uiFor } from "../src/pve.mjs";
import { waitUntil } from "../third_party/tabernetes/wait.mjs";

const lab = { cluster: "gnx-abc123", nodes: ["pve-a", "pve-b"] };

test("la entrada web es pve-a, en 8006 y bajo kernel.gnx", () => {
  const ui = uiFor();
  assert.equal(ui.node, "pve-a");
  assert.equal(ui.port, 8006);
  assert.equal(ui.url, "https://pve1.kernel.gnx");
  assert.equal(ui.direct, "https://127.0.0.1:8006");
});

test("acepta solo los dos miembros en línea, con el nombre y quorum esperados", () => {
  const cluster = { type: "cluster", name: lab.cluster, quorate: 1 };
  const seed = { type: "node", name: "pve-a", online: 1 };
  const peer = { type: "node", name: "pve-b", online: true };
  assert.equal(clusterIsReady(clusterView([cluster, peer, seed]), lab), true);
  assert.equal(clusterIsReady(clusterView([seed]), lab), false);
  assert.equal(clusterIsReady(clusterView([cluster, seed, seed]), lab), false);
  assert.equal(clusterIsReady(clusterView([cluster, seed, { ...peer, online: 0 }]), lab), false);
  assert.equal(clusterIsReady(clusterView([{ ...cluster, quorate: 0 }, seed, peer]), lab), false);
  assert.equal(clusterIsReady(clusterView([{ ...cluster, name: "otro" }, seed, peer]), lab), false);
});

test("la espera vuelve a consultar el estado y puede agotarse", async () => {
  let calls = 0;
  const ready = await waitUntil(() => ++calls === 2, { timeout: 1_000, interval: 10 });
  assert.equal(ready, true);
  assert.equal(calls, 2);
  assert.equal(await waitUntil(() => false, { timeout: 30, interval: 10 }), null);
});
