<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# GNX

**Un clúster Proxmox VE de dos nodos, creado y comprobado con `pvecm`.**

GNX levanta el laboratorio con la imagen `tailnet-proxmox` y deja que PVE
haga su trabajo. `up` pone `pve-a` y `pve-b` en línea; `quorum` lee
`pvecm status` en cada uno y sale 0 solo si ambos confirman quorum. Una
invitación con la huella del certificado permite que el segundo nodo se
una sin fijar la IP de la semilla.

```sh
node cli/gnx.mjs cluster up
node cli/gnx.mjs cluster quorum
```

```text
pve-a ───── Corosync ───── pve-b
   └──── pvecm status en ambos ────┘
```

Dos nodos · quorum desde ambos · 9 pruebas · ~1m30s en CI.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `cluster up` | Crea o retoma el laboratorio y su clúster |
| `cluster status` | Estado JSON de los dos nodos; sale 1 sin quorum |
| `cluster quorum` | `pvecm status` en cada nodo; sale 1 sin quorum |
| `cluster invite` | Emite una invitación `gnx1.…` |
| `cluster join --invite TOKEN` | Une el otro nodo y verifica la huella |
| `cluster join --url URL --fingerprint PIN` | Igual, con el descriptor por HTTPS |
| `cluster stop` | Detiene sin borrar volúmenes |
| `cluster down` | Elimina contenedores y volúmenes de este laboratorio |

Requiere Linux x86-64, Docker Engine con Compose v2, `/dev/fuse` y Node 24
o posterior.

## Identidad e invitación

Cada laboratorio recibe 128 bits. De ahí salen el nombre PVE
`gnx-xxxxxx`, el proyecto Compose y la invitación:

```json
{ "v": 1, "id": "7ep6e9…", "cluster": "gnx-7ep6e9",
  "seed": "pve-a", "fingerprint": "AA:BB:…" }
```

La semilla viaja como **nombre**, no como IP. `join` resuelve el nombre en
ese momento, lee el certificado desde el nodo que se une y aborta si la
huella no coincide; si cambia el dominio, se emite otra invitación con la
misma identidad. `.gnx/lab.json` guarda esa identidad y está ignorado por
git.

## HTTPS

```sh
node cli/gnx.mjs cluster join --url https://pve-a.example.net/gnx/lab.json \
  --fingerprint SHA256:AA:BB:…
```

`src/trust.mjs` fija el certificado **antes de leer el cuerpo** y rechaza
`http://`, una huella distinta o un cuerpo demasiado grande. Servir ese
documento queda fuera de este corte.

## Verificación

`node --test` cubre identidad, invitación, estado, espera acotada y TLS con
un certificado real. El workflow [`PVE lab`](.github/workflows/pve-lab.yml)
crea el clúster, repite `up`, emite y valida una invitación, comprueba
quorum desde ambos nodos y elimina solo su laboratorio. La aceptación es un
clúster real con dos miembros y `Quorate: Yes`, no un manifiesto.

## Límites

- PVE no se ejecuta en una pestaña ni en WebAssembly: necesita un
  contenedor Linux privilegiado con `/dev/fuse`.
- No crea invitados, HA ni migraciones; no adopta nodos existentes.
- Corosync es la autoridad del quorum. Kubernetes y las pestañas, cuando
  lleguen, solo presentan ese estado.

La pestaña «Nuevo clúster» está propuesta, no implementada:
[`docs/propuesta-pestana-cluster.md`](docs/propuesta-pestana-cluster.md).

## Licencia

GPL-2.0-or-later. La espera acotada se adaptó de Tabernetes (MIT); la copia
de referencia y su procedencia están en
[`third_party/tabernetes/`](third_party/tabernetes/). La imagen de PVE es
el contenedor publicado de `tailnet-proxmox`, fijado por digest; PVE y
`pvecm` pertenecen a Proxmox Server Solutions.
