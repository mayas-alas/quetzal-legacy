#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import {
  clusterCreate, clusterDown, clusterInvite, clusterJoin, clusterQuorum, clusterStatus, clusterStop, clusterUp,
} from "../src/pve.mjs";
import { hostCheck } from "../src/host.mjs";

const usage = `Uso:
  gnx host check                    verifica Linux, Docker, Compose y /dev/fuse
  gnx cluster create                crea la semilla pve-a y su clúster
  gnx cluster up                    atajo de create + join para CI
  gnx cluster status                estado JSON; sale 1 si no hay quorum
  gnx cluster quorum                pvecm status en cada nodo; sale 1 si falta quorum
  gnx cluster invite [--host H]     imprime una invitación para un nodo nuevo
  gnx cluster join --invite TOKEN [--node pve-b] [--password-stdin]
  gnx cluster join --url URL --fingerprint PIN [...]
  gnx cluster stop                  detiene sin borrar volúmenes
  gnx cluster down                  elimina contenedores y volúmenes del laboratorio`;

function flags(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--password-stdin") {
      out.passwordStdin = true;
    } else if (arg.startsWith("--")) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} necesita un valor.`);
      out[arg.slice(2)] = value;
      i += 1;
    } else {
      throw new Error(`Argumento inesperado: ${arg}`);
    }
  }
  return out;
}

async function stdinLine() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0];
}

const [group, action, ...rest] = process.argv.slice(2);
try {
  if (!group || group === "--help") {
    console.log(usage);
  } else if (group === "host") {
    if (action !== "check") throw new Error(usage);
    const report = await hostCheck();
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } else if (group !== "cluster") {
    throw new Error(usage);
  } else {
    const options = flags(rest);
    if (action === "create") {
      await clusterCreate(console.log);
    } else if (action === "up") {
      await clusterUp(console.log);
    } else if (action === "status") {
      const status = await clusterStatus();
      console.log(JSON.stringify(status, null, 2));
      if (!status.ready) process.exitCode = 1;
    } else if (action === "quorum") {
      const quorum = await clusterQuorum();
      console.log(JSON.stringify(quorum, null, 2));
      if (!quorum.ok) process.exitCode = 1;
    } else if (action === "invite") {
      const { token } = await clusterInvite({ host: options.host, log: message => console.error(message) });
      console.log(token);
    } else if (action === "join") {
      await clusterJoin({
        invite: options.invite,
        url: options.url,
        fingerprint: options.fingerprint,
        node: options.node,
        password: options.passwordStdin ? await stdinLine() : undefined,
        log: console.log,
      });
    } else if (action === "stop") {
      await clusterStop();
    } else if (action === "down") {
      await clusterDown();
    } else {
      throw new Error(usage);
    }
  }
} catch (error) {
  console.error(`gnx: ${error.message}`);
  process.exitCode = 1;
}
