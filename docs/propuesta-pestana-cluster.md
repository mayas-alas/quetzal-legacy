<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# Pestaña «Nuevo clúster»

**Propuesta · 12 de diciembre de 2026 · sin implementación**

Una pestaña que muestra los dos nodos PVE y abre el panel real en 8006.
No ejecuta el clúster: lo observa.

## La restricción

PVE necesita un contenedor Linux privilegiado con `/dev/fuse`; los
invitados necesitan `/dev/kvm`. Kubewasm ejecuta Linux en WebAssembly y sus
nodos son KWOK, que simula kubelets y no arranca contenedores. Por eso el
8006 lo sirve siempre `tailnet-proxmox` en un host Linux, y `pvecm` sigue
siendo la única autoridad del quorum.

## Un solo camino

Se adapta la interfaz de Kubewasm a los datos reales. No hay una consola
intermedia ni una segunda presentación que luego se reemplace.

```text
Host Linux x86-64
┌──────────────────────────────────────────────┐
│ pve-a (:8006 TLS) ◄── Corosync ──► pve-b     │
└───────────────┬──────────────────────────────┘
                │ gnx cluster quorum (JSON)
┌───────────────▼──────────────────────────────┐
│ Pestaña «Nuevo clúster»                      │
│ topología · votos · quorum · abrir 8006      │
└──────────────────────────────────────────────┘
```

| Modo | Datos | Autoridad |
| --- | --- | --- |
| Real | `gnx cluster quorum` | `pvecm` |
| Simulado (opcional) | KWOK de Kubewasm | ninguna; solo demo |

El modo simulado no forma parte de la aceptación y nunca declara quorum.

## Qué se reutiliza

| Pieza de Kubewasm | Uso |
| --- | --- |
| `src/components/TopologyMap.tsx` | tarjetas de nodos y enlace Corosync |
| `src/components/ResourceExplorer.tsx` | lista de nodos y servicios |
| `src/components/ObjectInspector.tsx` | detalle de un nodo |
| `src/components/LogViewer.tsx` | salida de `pvecm status` |
| `src/components/TerminalPane.tsx` | terminal xterm opcional |
| `src/styles/tui.css` | lenguaje visual |
| `scripts/vite-tcp-bridge.ts` | puente TCP↔WebSocket, acotado a loopback |

`src/vm/cluster-manager.ts` no se reutiliza tal cual: está acoplado a las
dos VMs de la pestaña. Se sustituye por un adaptador que lee el JSON de
`gnx cluster quorum`.

## Aceptación

- El build de la pestaña pasa y no incluye binarios de Kubernetes.
- Con el laboratorio en marcha, muestra `pve-a` y `pve-b`, sus votos y
  `quorum: yes`; si un nodo cae, lo refleja y la consulta sale distinta
  de 0.
- El enlace a 8006 abre el panel real.
- El modo simulado, si está visible, se identifica en pantalla y en el
  JSON.

## El puerto 8006

1. **Una sola entrada.** El host publica 8006 en la red interna o en la
   tailnet, nunca en Internet abierto.
2. **Huella anunciada.** La pestaña muestra la huella del certificado; el
   enlace no se habilita sin coincidencia.
3. **Ventana nueva.** PVE no está pensado para `iframe` entre orígenes.
   Un proxy con certificado válido delante de 8006 es opcional y no cambia
   la autoridad del clúster.
4. **Rotación.** Si PVE regenera su certificado, se emite otra invitación.
   No se desactiva la verificación.

## Después: k3s

Solo si se quiere que Kubernetes aloje el laboratorio: un StatefulSet de
dos Pods privilegiados con `/dev/fuse`, `/dev/kvm` opcional, volúmenes
persistentes y un Service para 8006. Antes de invertir en esa capa hay que
validar Corosync sobre la red de k3s; si no se comporta como Compose,
Compose sigue siendo el runtime y Kubernetes queda como presentación. No es
un paso de esta propuesta.

## Decisión

Implementar la pestaña contra los datos reales, con el modo simulado
opcional y etiquetado.
