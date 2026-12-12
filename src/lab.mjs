// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeFingerprint } from "./trust.mjs";

// 128 random bits, the same width Tabernetes uses for a tab's name
// (third_party/tabernetes/upstream/internal/agent/join_test.go).
export const ID_BYTES = 16;
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{26}$/;
const NAME_PATTERN = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const HOST_PATTERN = /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
const TOKEN_PREFIX = "gnx1.";

export const defaultNodes = ["pve-a", "pve-b"];

export const labFile = () => process.env.GNX_LAB_FILE
  ?? fileURLToPath(new URL("../.gnx/lab.json", import.meta.url));

function base32(bytes) {
  let value = 0;
  let bits = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function newLabId(bytes = randomBytes(ID_BYTES)) {
  if (bytes.length !== ID_BYTES) throw new Error(`La identidad necesita ${ID_BYTES} bytes.`);
  return base32(bytes);
}

// PVE limits the cluster name to 15 characters and a node-like alphabet.
export function clusterNameFor(id) {
  if (!ID_PATTERN.test(id)) throw new Error(`Identificador de laboratorio inválido: ${id}`);
  const name = `gnx-${id.slice(0, 6)}`;
  if (name.length > 15 || !NAME_PATTERN.test(name)) throw new Error(`Nombre de clúster inválido: ${name}`);
  return name;
}

export function createLab(nodes = defaultNodes) {
  const id = newLabId();
  return { v: 1, id, cluster: clusterNameFor(id), nodes: [...nodes], createdAt: new Date().toISOString() };
}

export function assertLab(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Identidad de laboratorio inválida.");
  if (value.v !== 1) throw new Error(`Versión de laboratorio no soportada: ${value.v}`);
  if (!ID_PATTERN.test(value.id)) throw new Error("Identificador de laboratorio inválido.");
  if (value.cluster !== clusterNameFor(value.id)) throw new Error("El nombre del clúster no corresponde al identificador.");
  if (!Array.isArray(value.nodes) || value.nodes.length < 2
      || value.nodes.some(node => !NAME_PATTERN.test(node))
      || new Set(value.nodes).size !== value.nodes.length) {
    throw new Error("La lista de nodos del laboratorio es inválida.");
  }
  return value;
}

export function assertDescriptor(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invitación inválida.");
  if (value.v !== 1) throw new Error(`Versión de invitación no soportada: ${value.v}`);
  if (!ID_PATTERN.test(value.id)) throw new Error("La invitación no trae un identificador válido.");
  if (value.cluster !== clusterNameFor(value.id)) throw new Error("El clúster de la invitación no corresponde a su identificador.");
  if (typeof value.seed !== "string" || !HOST_PATTERN.test(value.seed)) throw new Error("La invitación no trae un nodo semilla válido.");
  if (typeof value.fingerprint !== "string") throw new Error("La invitación no trae huella de certificado.");
  return {
    v: 1,
    id: value.id,
    cluster: value.cluster,
    seed: value.seed,
    fingerprint: normalizeFingerprint(value.fingerprint),
  };
}

export function descriptorFor(lab, { seed, fingerprint }) {
  return assertDescriptor({ v: 1, id: lab.id, cluster: lab.cluster, seed, fingerprint });
}

export function encodeInvite(descriptor) {
  const value = assertDescriptor(descriptor);
  return TOKEN_PREFIX + Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function decodeInvite(token) {
  if (typeof token !== "string" || !token.startsWith(TOKEN_PREFIX)) {
    throw new Error("La invitación no tiene el formato gnx1.");
  }
  let value;
  try {
    value = JSON.parse(Buffer.from(token.slice(TOKEN_PREFIX.length), "base64url").toString("utf8"));
  } catch {
    throw new Error("La invitación está truncada o corrupta.");
  }
  return assertDescriptor(value);
}

export async function readLab(file = labFile()) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return assertLab(JSON.parse(text));
}

export async function ensureLab(file = labFile()) {
  const existing = await readLab(file);
  if (existing) return { lab: existing, created: false };
  const lab = createLab();
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(lab, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, file);
  return { lab, created: true };
}
