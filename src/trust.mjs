// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import { request } from "node:https";

const PIN_PATTERN = /^(([0-9A-F]{2}):){31}[0-9A-F]{2}$/;

// Accepts what openssl prints (`sha256 Fingerprint=AB:…`) and plain digests.
export function normalizeFingerprint(value) {
  if (typeof value !== "string") throw new Error("Falta la huella SHA-256 del certificado.");
  const colon = value.match(/(?:[0-9a-f]{2}:){31}[0-9a-f]{2}/i)?.[0];
  const hex = (colon ?? value.trim().replace(/^sha256[:\s]*/i, "").replace(/[^0-9a-f]/gi, "")).replaceAll(":", "");
  if (hex.length !== 64) throw new Error(`Huella SHA-256 inválida: ${value}`);
  const pin = hex.toUpperCase().match(/../g).join(":");
  if (!PIN_PATTERN.test(pin)) throw new Error(`Huella SHA-256 inválida: ${value}`);
  return pin;
}

export function fingerprintOf(certificate) {
  if (!certificate?.fingerprint256) throw new Error("El servidor no presentó un certificado.");
  return normalizeFingerprint(certificate.fingerprint256);
}

// The bootstrap document is public; its integrity rests on the pin that
// travels out of band. The pin is checked before any response is read, so a
// wrong host cannot redirect the join to another cluster.
export async function fetchPinned(url, pin, { timeout = 15_000, maxBytes = 64 * 1024, headers = {} } = {}) {
  const expected = normalizeFingerprint(pin);
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error(`URL de arranque inválida: ${url}`);
  }
  if (target.protocol !== "https:") throw new Error("El documento de arranque debe servirse por HTTPS.");

  return new Promise((resolve, reject) => {
    let verified = false;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const req = request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || 443,
      path: `${target.pathname}${target.search}`,
      method: "GET",
      rejectUnauthorized: false,
      agent: false,
      headers: { accept: "application/json", ...headers },
    }, response => {
      if (!verified) {
        response.destroy();
        return fail(new Error("El servidor respondió antes de verificar el certificado."));
      }
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy();
          return fail(new Error("El documento de arranque es demasiado grande."));
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        if (settled) return;
        settled = true;
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8"), fingerprint: expected });
      });
      response.on("error", fail);
    });
    req.on("socket", socket => socket.on("secureConnect", () => {
      try {
        const actual = fingerprintOf(socket.getPeerCertificate());
        if (actual !== expected) throw new Error(`La huella del certificado no coincide: ${actual}`);
        verified = true;
      } catch (error) {
        req.destroy(error);
        fail(error);
      }
    }));
    req.on("error", error => fail(error.message.includes("certificate") ? error : new Error(
      `No se pudo leer el documento de arranque: ${error.message}`, { cause: error })));
    req.setTimeout(timeout, () => req.destroy(new Error(`Tiempo agotado al leer ${target.host}.`)));
    req.end();
  });
}
