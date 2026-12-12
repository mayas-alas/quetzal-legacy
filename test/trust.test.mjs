// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import test from "node:test";
import { fetchPinned, normalizeFingerprint } from "../src/trust.mjs";

const key = readFileSync(new URL("./fixtures/localhost-key.pem", import.meta.url));
const cert = readFileSync(new URL("./fixtures/localhost-cert.pem", import.meta.url));
const pin = new X509Certificate(cert).fingerprint256;
const text = "{\"v\":1}";

function serve(handler = (_request, response) => response.end(text)) {
  const server = createServer({ key, cert }, handler);
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve(server)));
}

test("normaliza huellas de openssl, de Node y sueltas", () => {
  assert.equal(normalizeFingerprint(pin), pin);
  assert.equal(normalizeFingerprint(`sha256 Fingerprint=${pin}`), pin);
  assert.equal(normalizeFingerprint(pin.replaceAll(":", "").toLowerCase()), pin);
  assert.throws(() => normalizeFingerprint("00:11"), /inválida/);
  assert.throws(() => normalizeFingerprint(undefined), /Falta/);
});

test("lee el documento solo si la huella TLS coincide", async t => {
  const server = await serve();
  t.after(() => server.close());
  const url = `https://127.0.0.1:${server.address().port}/lab.json`;
  const document = await fetchPinned(url, pin);
  assert.equal(document.status, 200);
  assert.equal(document.body, text);
  await assert.rejects(fetchPinned(url, "aa:".repeat(31) + "bb"), /no coincide/);
});

test("no acepta HTTP ni respuestas enormes", async t => {
  await assert.rejects(fetchPinned("http://127.0.0.1:1/lab.json", pin), /HTTPS/);
  const server = await serve((_request, response) => response.end("x".repeat(1024)));
  t.after(() => server.close());
  const url = `https://127.0.0.1:${server.address().port}/lab.json`;
  await assert.rejects(fetchPinned(url, pin, { maxBytes: 128 }), /demasiado grande/);
});
