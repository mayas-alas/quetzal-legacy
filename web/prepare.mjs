// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors

import { execFileSync } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchDistro } from "unkernel/node";

const root = fileURLToPath(new URL("..", import.meta.url));
const target = resolve(root, "target", "vuelo");
execFileSync("cargo", [
  "build", "--locked", "--release", "-p", "vuelo-session",
  "--target", "wasm32-unknown-unknown", "--target-dir", target,
], { cwd: root, stdio: "inherit" });
await mkdir("public/runtime", { recursive: true });
await copyFile(
  resolve(target, "wasm32-unknown-unknown/release/vuelo_session.wasm"),
  "public/runtime/session.wasm",
);
const distro = await fetchDistro("debian", { cacheDir: resolve(target, "images") });
await mkdir("public/images", { recursive: true });
await copyFile(distro, "public/images/debian.erofs");
