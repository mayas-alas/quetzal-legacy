// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  clusterNameFor, decodeInvite, descriptorFor, encodeInvite, ensureLab, newLabId, readLab,
} from "../src/lab.mjs";

test("el identificador es único, estable y utilizable como nombre de clúster", () => {
  const ids = new Set(Array.from({ length: 500 }, () => newLabId()));
  assert.equal(ids.size, 500);
  for (const id of ids) {
    assert.match(id, /^[0-9a-hjkmnp-tv-z]{26}$/);
    const name = clusterNameFor(id);
    assert.match(name, /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/);
    assert.ok(name.length <= 15);
    assert.equal(clusterNameFor(id), name);
  }
  assert.notEqual(clusterNameFor([...ids][0]), clusterNameFor([...ids][1]));
});

test("la invitación lleva identidad, semilla y huella; rechaza lo alterado", () => {
  const lab = { v: 1, id: newLabId(), cluster: "placeholder", nodes: ["pve-a", "pve-b"] };
  lab.cluster = clusterNameFor(lab.id);
  const descriptor = descriptorFor(lab, {
    seed: "pve-a.tailnet.example",
    fingerprint: "aa:".repeat(31) + "bb",
  });
  const token = encodeInvite(descriptor);
  assert.deepEqual(decodeInvite(token), descriptor);

  const tampered = JSON.parse(Buffer.from(token.slice(5), "base64url").toString());
  tampered.cluster = "gnx-other";
  const forged = "gnx1." + Buffer.from(JSON.stringify(tampered)).toString("base64url");
  assert.throws(() => decodeInvite(forged), /no corresponde/);
  assert.throws(() => decodeInvite("gnx1.not-json"), /truncada|corrupta/);
  assert.throws(() => decodeInvite("nope"), /formato gnx1/);
  assert.throws(() => descriptorFor(lab, { seed: "bad host", fingerprint: descriptor.fingerprint }), /semilla/);
  assert.throws(() => descriptorFor(lab, { seed: "pve-a", fingerprint: "00:11" }), /Huella/);
});

test("el laboratorio se guarda una sola vez y se relee igual", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gnx-lab-"));
  const file = join(dir, "lab.json");
  try {
    const first = await ensureLab(file);
    assert.equal(first.created, true);
    const second = await ensureLab(file);
    assert.equal(second.created, false);
    assert.deepEqual(second.lab, first.lab);
    assert.deepEqual(await readLab(file), first.lab);
    const stored = JSON.parse(await readFile(file, "utf8"));
    assert.equal(stored.cluster, clusterNameFor(stored.id));
    assert.equal(stored.nodes.length, 2);
    assert.match(stored.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("un archivo de laboratorio incoherente no se acepta", async () => {
  const dir = await mkdtemp(join(tmpdir(), "gnx-lab-"));
  const file = join(dir, "lab.json");
  try {
    const lab = (await ensureLab(file)).lab;
    const { writeFile } = await import("node:fs/promises");
    await writeFile(file, JSON.stringify({ ...lab, cluster: "gnx-otro" }));
    await assert.rejects(readLab(file), /no corresponde/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
