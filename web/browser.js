// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors

import { FitAddon, init, Terminal } from "ghostty-web";
import { checkSupport, ConsoleRouter, createKernel, MemoryFs, resetDataDisk } from "unkernel/web";

const base = import.meta.env.BASE_URL;
const byId = id => document.getElementById(id);
const status = byId("phase");
const disk = { name: "quetzal-vuelo", backend: "idb" };
const phases = { idle: 0, starting: 1, running: 2, stopping: 3 };
const events = { start: 0, booted: 1, stop: 2, stopped: 3, failed: 4, exited: 5, stopFailed: 6 };

async function connect() {
  const support = await checkSupport();
  if (!support.ok || !crossOriginIsolated) {
    throw new Error(`Este navegador necesita JSPI y aislamiento de origen. ${support.problems.join("; ")}`);
  }
  const response = await fetch(`${base}runtime/session.wasm`);
  if (!response.ok) throw new Error(`Módulo de sesión: HTTP ${response.status}`);
  const { instance } = await WebAssembly.instantiateStreaming(response);
  const event = instance.exports.session_event;
  await init();
  const terminal = new Terminal({
    cursorBlink: true,
    fontSize: 14,
    theme: { background: "#1a1b26", foreground: "#c0caf5", cursor: "#c0caf5" },
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(byId("terminal"));
  fit.fit();
  fit.observeResize();

  let guest = null;
  let phase = phases.idle;
  let timer;
  let resetting = false;
  const shortcuts = [...document.querySelectorAll("[data-command]")];

  function render() {
    const busy = resetting || phase === phases.starting || phase === phases.stopping;
    byId("start").disabled = busy || guest !== null;
    byId("stop").disabled = busy || guest === null;
    byId("restart").disabled = busy || guest === null;
    byId("reset").disabled = busy;
    for (const button of shortcuts) button.disabled = busy || guest === null;
    status.textContent = resetting ? "Limpiando el disco local…" : [
      "Lista para arrancar · sin red", "Arrancando Debian…",
      "Debian en ejecución · sin red", "Apagando…", "La sesión terminó con un error",
    ][phase];
  }

  function transition(code) {
    const next = event(code);
    if (next < 0) throw new Error("La sesión recibió una transición fuera de orden");
    phase = next;
    render();
  }

  function finish() {
    clearInterval(timer);
    guest = null;
    byId("metrics").textContent = "";
  }

  async function start() {
    transition(events.start);
    terminal.clear();
    try {
      const router = new ConsoleRouter({ onUserOutput: text => terminal.write(text) });
      const startup = byId("startup").value.trim();
      const persistent = byId("persist").checked;
      const vm = await createKernel({
        worker: false,
        distro: new URL(`${base}images/debian.erofs`, location.href).href,
        consoleSize: { cols: terminal.cols, rows: terminal.rows },
        disks: persistent ? [{ kind: "data", template: "bundled", ...disk }] : [],
        mounts: {
          "/mnt/vuelo": new MemoryFs({
            "LEEME.txt": "Vuelo: usa /data para tus archivos cuando esté habilitado el disco persistente.\n",
          }),
        },
        onOutput: bytes => {
          if (byId("kernel-log").checked) {
            router.flush();
            terminal.write(bytes);
          } else {
            router.write(bytes);
          }
        },
        onProgress: progress => {
          const stages = {
            download: "Descargando el kernel…", compile: "Compilando WebAssembly…",
            memory: "Reservando memoria…", start: "Arrancando Debian…",
          };
          status.textContent = stages[progress.stage] ?? "Preparando Debian…";
        },
      });
      guest = vm;
      transition(events.booted);
      terminal.focus();
      timer = setInterval(() => {
        const stats = vm.stats();
        byId("metrics").textContent = `${stats.cpus} CPU · ${vm.memoryMiB} MiB · ${Math.floor(stats.uptimeMs / 1000)} s · JIT: ${stats.jit.compiled} · Sin red`;
      }, 1000);
      void vm.exited.then(exit => {
        if (guest !== vm || phase === phases.stopping) return;
        finish();
        transition(exit.code === 0 ? events.exited : events.failed);
      });
      if (startup) {
        void vm.exec("true").then(() => {
          if (guest === vm && phase === phases.running) vm.write(`${startup}\n`);
        }).catch(error => {
          if (guest === vm) terminal.writeln(`\r\nComando de inicio: ${error.message}`);
        });
      }
    } catch (error) {
      finish();
      transition(events.failed);
      terminal.writeln(`\r\nNo arrancó Debian: ${error.message}`);
    }
  }

  async function stop() {
    if (!guest) return true;
    transition(events.stop);
    try {
      await guest.stop();
      finish();
      transition(events.stopped);
      return true;
    } catch (error) {
      transition(events.stopFailed);
      terminal.writeln(`\r\nNo se pudo apagar: ${error.message}`);
      return false;
    }
  }

  terminal.onData(bytes => guest?.write(bytes));
  terminal.onResize(({ cols, rows }) => guest?.resize(cols, rows));
  for (const button of shortcuts) {
    button.onclick = () => {
      guest?.write(`${button.dataset.command}\n`);
      terminal.focus();
    };
  }
  byId("start").onclick = start;
  byId("stop").onclick = stop;
  byId("restart").onclick = async () => { if (await stop()) await start(); };
  byId("clear").onclick = () => terminal.clear();
  byId("clear").disabled = false;
  byId("reset").onclick = async () => {
    if (!confirm("¿Borrar el disco local de Vuelo? Se eliminarán los datos guardados en /data.")) return;
    resetting = true;
    render();
    try {
      if (await stop()) {
        await resetDataDisk(disk);
        terminal.writeln("\r\nDisco local borrado.");
      }
    } catch (error) {
      terminal.writeln(`\r\nNo se pudo borrar el disco: ${error.message}`);
    } finally {
      resetting = false;
      render();
    }
  };
  render();
}

connect().catch(error => { status.textContent = error.message; });
