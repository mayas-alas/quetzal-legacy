<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# Pestaña «Nuevo clúster»

**Propuesta · 12 de diciembre de 2026 · pasos 0–2 implementados; vista pendiente**

Una pestaña que muestra un nodo PVE real y abre el clúster en 8006. El
nodo vive en un contenedor del host; la pestaña no ejecuta PVE ni vota.

## Qué hay y qué falta

Hoy `cluster create` deja la semilla, `cluster join` une `pve-b`, `quorum`
lo comprueba desde ambos y `pve-a` publica 8006. Falta la vista y su
integración con esos datos.

## El camino

| Paso | Entrega | Aceptación |
| --- | --- | --- |
| 0. Host | `gnx host check` verifica Linux x86-64, Docker, Compose y `/dev/fuse`; la preparación es manual | El check pasa y `pve1.kernel.gnx` resuelve al host |
| 1. Semilla | `gnx cluster create` arranca `pve-a`, crea el clúster y publica 8006 | `https://pve1.kernel.gnx` responde con la huella anunciada |
| 2. Unión | `gnx cluster join --invite` arranca `pve-b`, verifica la huella y lo une | Dos nodos; `gnx cluster quorum` sale 0 desde ambos |
| 3. Vista | `gnx web` sirve una pestaña por nodo y lee el JSON real | Dos pestañas; cerrarlas no cambia el quórum |

`cluster up` queda como atajo de `create` + `join` para CI. No es un
segundo camino.

## El host

El primer setup es el host, no la pestaña. Linux x86-64; Ubuntu 24.04 es la
referencia. Docker Engine con Compose v2, `/dev/fuse` y, solo para
invitados, `/dev/kvm`. La entrada web usa `https://{ui}.kernel.gnx`
(`{ui}` es el nombre de la entrada web; el primer nodo usa `pve1`);
`pve1.kernel.gnx` se resuelve a `127.0.0.1` o a la IP de la tailnet.

GNX no instala el sistema operativo: prepara un Linux existente. En
Windows o macOS hace falta una VM Linux; PVE no se ejecuta nativo. Si el
host no cumple, `gnx host check` dice qué falta antes de tocar Compose.

## Dos nodos, dos pestañas

La unidad de la vista es el nodo. La primera pestaña crea la semilla; la
segunda deja lista la invitación y el comando de unión. El objetivo sigue
siendo **dos nodos**: con uno no hay quorum y no se añade un tercero para
la demo.

Una pestaña es la consola de un nodo. El nodo es un contenedor
`tailnet-proxmox` y el único miembro de Corosync. Cerrar la pestaña no
cambia la membresía ni el quórum. La pestaña no arranca el segundo nodo:
copia el comando y muestra el resultado; el `join` lo ejecuta la CLI.

En este corte los dos contenedores viven en el mismo host. Un host por
nodo queda después: la invitación ya lo permite, la orquestación actual no.

## Una sola entrada 8006

Solo `pve-a` publica 8006, en `127.0.0.1` por defecto. `pve-b` no publica
nada: su `pveproxy` queda en la red interna y `pve-a` lo alcanza para
gestionar el clúster. `pve-a` usa además una red de entrada (`edge`):
Docker no publica puertos de un contenedor conectado solo a una red
`internal`. El navegador habla solo con `pve-a`.

La liga es `https://{ui}.kernel.gnx`; por defecto,
`https://pve1.kernel.gnx`. El nombre termina en el 8006 de `pve-a`; sin
ingress, el acceso directo es `https://pve1.kernel.gnx:8006`. El certificado
es el de PVE; la vista muestra su huella. Un ingress local con CA propia
evita el aviso del navegador; no cambia el puerto real ni la autoridad.

## La vista

Inspirada en tabernet.es, con la capa PVE visible. El esquema muestra la
disposición; las cifras salen de `gnx cluster quorum`.

```text
┌──────────────────────────────────────────────────────────────┐
│ GNX                                  host Linux · Compose    │
│ Dos nodos. Un clúster. Quorum real.                          │
│ [Crear el primer nodo]                    [Abrir PVE 8006]   │
│                                                              │
│  host Linux                                                  │
│  ┌──────────────────────┐      ┌──────────────────────┐      │
│  │ tailnet-proxmox      │      │ tailnet-proxmox      │      │
│  │ pve-a · :8006        │◄────►│ pve-b · interno      │      │
│  └──────────────────────┘      └──────────────────────┘      │
│                                                              │
│  — nodos · quorum — · — votos · 8006: pve-a · edad —         │
│                                                              │
│  Topología   Actividad   Invitación   Última comprobación    │
└──────────────────────────────────────────────────────────────┘
```

- Métricas reales: nodos, votos, quorum, edad, última comprobación,
  huella y nodo que sirve 8006.
- Topología: host → contenedores → Corosync; `pve-a` marcado como entrada
  web; `pve-b` como interno; la pestaña fuera del clúster.
- Actividad: `pvecm status`, `join` y cambios de quórum. Sin datos
  inventados.
- Acciones: abrir 8006, copiar invitación y comando, comprobar quorum.
  Nada de escritura sobre PVE desde la vista.

Se toma el lenguaje visual de Kubewasm (topología, inspector, logs y
terminal) y se descarta su simulador KWOK: aquí los nodos son contenedores
PVE reales. `cluster-manager` se sustituye por un adaptador al JSON de GNX.

## Aceptación

1. `gnx host check` pasa en Ubuntu 24.04.
2. `cluster create` deja `pve-a` y `https://pve1.kernel.gnx` responde.
3. `cluster join` deja `pve-b` y `cluster quorum` sale 0 desde ambos.
4. Solo `pve-a` publica 8006; `pve-b` no tiene puerto en el host.
5. `gnx web` muestra dos pestañas con datos reales; cerrarlas no altera
   el quórum.
6. No hay PVE en WebAssembly ni quorum simulado.

## Fuera de alcance

- PVE o KVM dentro de una pestaña.
- Tercer nodo, QDevice, HA, invitados y migraciones.
- Un host por nodo y unión remota.
- k3s como runtime.
- Exposición pública de 8006.
- Instalar el sistema operativo del host.

## Decisión

Aprobar el camino host → semilla → unión → pestaña. La pestaña es consola,
no miembro; el 8006 sale solo de `pve-a`; el objetivo son dos nodos.
