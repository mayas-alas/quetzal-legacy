// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { lookup } from "node:dns/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const MIN_NODE_MAJOR = 24;
const UI_HOST = "pve1.kernel.gnx";

async function docker(args) {
  try {
    const { stdout } = await run("docker", args, { encoding: "utf8", timeout: 15_000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function composeVersion() {
  return await docker(["compose", "version", "--short"])
    ?? await docker(["compose", "version"]);
}

async function fuseDevice() {
  try {
    return (await stat("/dev/fuse")).isCharacterDevice();
  } catch {
    return false;
  }
}

async function uiAddress() {
  try {
    return (await lookup(UI_HOST)).address;
  } catch {
    return null;
  }
}

export function evaluateHost({ platform, arch, nodeVersion, docker, compose, fuse, ui }) {
  const nodeMajor = Number.parseInt(String(nodeVersion), 10);
  const checks = [
    { name: "linux", ok: platform === "linux", detail: platform },
    { name: "x86-64", ok: arch === "x64", detail: arch },
    {
      name: "node",
      ok: Number.isInteger(nodeMajor) && nodeMajor >= MIN_NODE_MAJOR,
      detail: nodeVersion,
    },
    { name: "docker", ok: Boolean(docker), detail: docker ?? "sin daemon" },
    { name: "compose", ok: Boolean(compose), detail: compose ?? "sin Compose v2" },
    { name: "fuse", ok: fuse, detail: fuse ? "/dev/fuse" : "falta /dev/fuse" },
    {
      name: "ui",
      ok: Boolean(ui),
      optional: true,
      detail: ui ? `${UI_HOST} -> ${ui}` : `${UI_HOST} no resuelve; usa https://127.0.0.1:8006`,
    },
  ];
  return {
    ok: checks.filter(check => !check.optional).every(check => check.ok),
    platform,
    arch,
    node: nodeVersion,
    checks,
  };
}

export async function hostCheck() {
  const [dockerVersion, compose, fuse, ui] = await Promise.all([
    docker(["info", "--format", "{{.ServerVersion}}"]),
    composeVersion(),
    fuseDevice(),
    uiAddress(),
  ]);
  return evaluateHost({
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.versions.node,
    docker: dockerVersion,
    compose,
    fuse,
    ui,
  });
}
