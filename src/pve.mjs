// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { isIPv4 } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { waitUntil } from "../third_party/tabernetes/wait.mjs";
import { assertDescriptor, decodeInvite, descriptorFor, encodeInvite, ensureLab, readLab } from "./lab.mjs";
import { fetchPinned, normalizeFingerprint } from "./trust.mjs";

const run = promisify(execFile);
const composeFile = fileURLToPath(new URL("../lab/compose.yaml", import.meta.url));
const seed = "pve-a";
const peer = "pve-b";
const UI_HOST = "pve1.kernel.gnx";
const UI_PORT = 8006;
const enabled = value => value === true || value === 1;

// The Docker project and the PVE cluster both derive from the lab id, so a
// second checkout with the same invite lands in the same cluster instead of
// starting a new one.
export const projectFor = lab => `gnx-${lab.id.slice(0, 8)}`;

// pve-a is the only published web entry. pve-b keeps its pveproxy internal.
export function uiFor() {
  return {
    node: seed,
    host: UI_HOST,
    url: `https://${UI_HOST}`,
    direct: `https://127.0.0.1:${UI_PORT}`,
    port: UI_PORT,
  };
}

async function compose(project, args, { input, timeout = 30_000, signal } = {}) {
  const cmd = run("docker", ["compose", "--project-name", project, "-f", composeFile, ...args], {
    encoding: "utf8",
    timeout,
    signal,
  });
  cmd.child.stdin.on("error", () => {});
  cmd.child.stdin.end(input);
  try {
    return (await cmd).stdout.trim();
  } catch (error) {
    const detail = [error.stdout, error.stderr].filter(Boolean).join("\n").trim();
    throw new Error(`docker compose ${args.slice(0, 3).join(" ")}: ${detail || error.message}`, { cause: error });
  }
}

const exec = (project, node, args, options) => compose(project, ["exec", "-T", node, ...args], options);

export function clusterView(rows) {
  if (!Array.isArray(rows)) throw new Error("Respuesta inesperada de pvesh /cluster/status.");
  return {
    cluster: rows.find(row => row.type === "cluster") ?? null,
    members: rows.filter(row => row.type === "node"),
  };
}

export function clusterIsReady(view, { cluster, nodes }) {
  return view.cluster?.name === cluster && enabled(view.cluster.quorate)
    && view.members.length === nodes.length
    && nodes.every(name => view.members.some(node => node.name === name && enabled(node.online)));
}

async function statusOf(project, node, signal) {
  const json = await exec(project, node, ["pvesh", "get", "/cluster/status", "--output-format", "json"], { signal });
  return clusterView(JSON.parse(json));
}

async function waitFor(step, check, timeout) {
  let lastError;
  const result = await waitUntil(async signal => {
    try {
      return await check(signal);
    } catch (error) {
      lastError = error;
      return false;
    }
  }, { timeout, interval: 2_000 });
  if (!result) throw new Error(`${step}: tiempo agotado.${lastError ? ` ${lastError.message}` : ""}`);
  return result;
}

async function nodeAddress(project, node, host) {
  const entry = await exec(project, node, ["getent", "ahostsv4", host]);
  const address = entry.split(/\s+/)[0];
  if (!isIPv4(address)) throw new Error(`No se resolvió la IPv4 de ${host} desde ${node}.`);
  return address;
}

// Read the certificate the joining node will actually see, not the one the
// host sees: the pin must bind the address used by pvecm.
async function certificatePin(project, node, host) {
  const out = await exec(project, node, ["sh", "-ec",
    `openssl s_client -connect ${host}:8006 </dev/null 2>/dev/null | openssl x509 -noout -sha256 -fingerprint`]);
  const hex = out.match(/=((?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i)?.[1];
  if (!hex) throw new Error(`No se pudo leer la huella del certificado de ${host} desde ${node}.`);
  return normalizeFingerprint(hex);
}

async function services(project) {
  return (await compose(project, ["config", "--services"])).split(/\s+/).filter(Boolean);
}

async function startNodes(project, nodes, log) {
  log?.(`Arrancando ${nodes.join(" y ")} desde la imagen fijada…`);
  await compose(project, ["up", "-d", "--no-recreate", ...nodes], { timeout: 600_000 });
}

async function waitForNode(project, node, timeout = 200_000) {
  return waitFor(`Arranque de ${node}`, async signal => {
    await exec(project, node, ["sh", "-ec", "systemctl is-active --quiet pve-cluster; systemctl is-active --quiet pveproxy; systemctl is-active --quiet pvedaemon"], { signal });
    return statusOf(project, node, signal);
  }, timeout);
}

async function context() {
  const lab = await readLab();
  if (!lab) throw new Error("No hay laboratorio. Ejecuta `gnx cluster create` o `gnx cluster up` primero.");
  return { lab, project: projectFor(lab) };
}

async function joinWith(project, descriptor, { node, password, log }) {
  const address = await nodeAddress(project, node, descriptor.seed);
  const pin = await certificatePin(project, node, descriptor.seed);
  if (pin !== descriptor.fingerprint) {
    throw new Error(`La huella de ${descriptor.seed} no coincide con la invitación; no se une.`);
  }
  const view = await statusOf(project, node);
  if (view.cluster?.name === descriptor.cluster) {
    log?.(`${node} ya pertenece a ${descriptor.cluster}; la huella coincide.`);
    return;
  }
  if (view.cluster) throw new Error(`${node} ya está en ${view.cluster}, no en ${descriptor.cluster}.`);
  let secret = password;
  let ephemeral = false;
  if (!secret) {
    // An isolated seed gets a throwaway password for the native join, sent
    // only over stdin and locked again as soon as pvecm returns.
    if (!(await services(project)).includes(descriptor.seed)) {
      throw new Error(`Falta la contraseña de root de ${descriptor.seed}: pásala con --password-stdin.`);
    }
    secret = randomBytes(32).toString("hex");
    await exec(project, descriptor.seed, ["chpasswd"], { input: `root:${secret}\n` });
    ephemeral = true;
  }
  try {
    log?.(`Uniendo ${node} a ${descriptor.cluster} con pvecm…`);
    await exec(project, node, ["pvecm", "add", address, "--link0", await nodeAddress(project, node, node),
      "--fingerprint", pin], { input: `${secret}\n`, timeout: 180_000 });
  } finally {
    if (ephemeral) await exec(project, descriptor.seed, ["passwd", "-l", "root"]);
  }
}

export async function clusterCreate(log = console.log) {
  const { lab, created } = await ensureLab();
  const project = projectFor(lab);
  log(`Laboratorio ${lab.id} (${lab.cluster})${created ? " creado" : ""}.`);
  await startNodes(project, [seed], log);
  const view = await waitForNode(project, seed);
  let existing = Boolean(view.cluster);
  if (existing && view.cluster.name !== lab.cluster) {
    throw new Error(`El laboratorio ya contiene ${view.cluster.name}, no ${lab.cluster}.`);
  }
  if (!existing) {
    const configured = await exec(project, seed, ["sh", "-ec", "test -f /etc/pve/corosync.conf && echo yes || echo no"]);
    if (configured === "yes") {
      // A persistent volume already holds a cluster: give Corosync time to
      // expose it instead of running `pvecm create` over the configuration.
      try {
        await waitFor("Clúster existente de pve-a", async signal => {
          const current = await statusOf(project, seed, signal);
          return current.cluster?.name === lab.cluster;
        }, 90_000);
      } catch (error) {
        throw new Error(`${error.message} El volumen ya tiene /etc/pve/corosync.conf, pero Corosync no arranca: revisa /etc/corosync/authkey o rehaz el laboratorio.`);
      }
      existing = true;
    }
  }
  if (!existing) {
    log("Creando el clúster con pvecm…");
    await exec(project, seed, ["pvecm", "create", lab.cluster, "--link0", await nodeAddress(project, seed, `${seed}.corosync`)], { timeout: 120_000 });
    await waitFor("Quorum inicial de pve-a", async signal => {
      const current = await statusOf(project, seed, signal);
      return current.cluster?.name === lab.cluster && enabled(current.cluster.quorate);
    }, 60_000);
  }
  const ui = uiFor();
  log(`${lab.cluster}: pve-a en línea${existing ? "" : "; quorum inicial listo"}.`);
  log(`UI del clúster: ${ui.url} (directo: ${ui.direct})`);
  log("Siguiente: node cli/gnx.mjs cluster invite");
  return { lab, project, created };
}

async function joinNode(project, lab, descriptor, { node = peer, password, log } = {}) {
  const local = await services(project);
  if (!local.includes(node)) {
    throw new Error(`${node} no es un servicio local; la unión remota no está soportada.`);
  }
  const start = [...new Set([...(local.includes(descriptor.seed) ? [descriptor.seed] : []), node])];
  await startNodes(project, start, log);
  await waitForNode(project, node);
  if (local.includes(descriptor.seed)) {
    await waitForNode(project, descriptor.seed);
    const seedView = await statusOf(project, descriptor.seed);
    if (seedView.cluster?.name !== descriptor.cluster) {
      throw new Error(`La semilla ${descriptor.seed} no está en ${descriptor.cluster}; ejecuta cluster create.`);
    }
  }
  await joinWith(project, descriptor, { node, password, log });
  await waitFor("Quorum visto desde ambos nodos", async signal => {
    const views = await Promise.all(lab.nodes.map(name => statusOf(project, name, signal)));
    return views.every(view => clusterIsReady(view, lab));
  }, 90_000);
  log?.(`${lab.cluster}: ${lab.nodes.join(" y ")} en línea; ambos reportan quorum.`);
  return descriptor;
}

export async function clusterUp(log = console.log) {
  const { lab, project } = await clusterCreate(log);
  const descriptor = descriptorFor(lab, { seed, fingerprint: await certificatePin(project, seed, "127.0.0.1") });
  await joinNode(project, lab, descriptor, { node: peer, log });
}

export async function clusterStatus() {
  const { lab, project } = await context();
  const rows = await Promise.all(lab.nodes.map(async node => {
    try {
      return [node, await statusOf(project, node)];
    } catch (error) {
      return [node, { error: error.message }];
    }
  }));
  return {
    id: lab.id,
    cluster: lab.cluster,
    ready: rows.every(([, view]) => !view.error && clusterIsReady(view, lab)),
    ui: uiFor(),
    nodes: Object.fromEntries(rows),
  };
}

// The native CLI is the authority: quorum is read from `pvecm status` on every
// node, and cross-checked against the API view for membership.
export async function clusterQuorum() {
  const { lab, project } = await context();
  const rows = await Promise.all(lab.nodes.map(async node => {
    try {
      const [text, view] = await Promise.all([
        exec(project, node, ["pvecm", "status"]),
        statusOf(project, node),
      ]);
      return {
        node,
        quorate: /^Quorate:\s+Yes\s*$/m.test(text),
        members: Number(text.match(/^Nodes:\s+(\d+)\s*$/m)?.[1] ?? Number.NaN),
        online: view.members.filter(member => enabled(member.online)).map(member => member.name),
        cluster: view.cluster?.name ?? null,
        ready: clusterIsReady(view, lab),
      };
    } catch (error) {
      return {
        node,
        quorate: false,
        members: null,
        online: [],
        cluster: null,
        ready: false,
        error: error.message,
      };
    }
  }));
  return {
    ok: rows.every(row => !row.error
      && row.quorate && row.members === lab.nodes.length && row.ready),
    id: lab.id,
    cluster: lab.cluster,
    ui: uiFor(),
    nodes: rows,
  };
}

export async function clusterInvite({ host, log } = {}) {
  const { lab, project } = await context();
  const descriptor = descriptorFor(lab, {
    seed: host ?? seed,
    fingerprint: await certificatePin(project, seed, "127.0.0.1"),
  });
  log?.(`Invitación para ${descriptor.cluster} (${descriptor.seed}).`);
  return { descriptor, token: encodeInvite(descriptor) };
}

export async function clusterJoin({ invite, url, fingerprint, node = peer, password, log } = {}) {
  const { lab, project } = await context();
  if (!lab.nodes.includes(node)) throw new Error(`${node} no pertenece al laboratorio ${lab.cluster}.`);
  let descriptor;
  if (invite) {
    descriptor = decodeInvite(invite);
  } else if (url) {
    if (!fingerprint) throw new Error("Para --url hace falta --fingerprint: el pin viaja fuera de banda.");
    const document = await fetchPinned(url, fingerprint);
    if (document.status !== 200) throw new Error(`El documento de arranque respondió ${document.status}.`);
    descriptor = assertDescriptor(JSON.parse(document.body));
  } else {
    throw new Error("Falta --invite o --url.");
  }
  if (descriptor.id !== lab.id || descriptor.cluster !== lab.cluster) {
    throw new Error(`La invitación pertenece a ${descriptor.cluster}, no a ${lab.cluster}.`);
  }
  await joinNode(project, lab, descriptor, { node, password, log });
  return descriptor;
}

export async function clusterStop() {
  const { project } = await context();
  return compose(project, ["stop"], { timeout: 150_000 });
}

export async function clusterDown() {
  const { project } = await context();
  return compose(project, ["down", "--volumes"], { timeout: 150_000 });
}
