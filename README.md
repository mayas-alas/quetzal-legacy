<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# GNX

**Un clúster Proxmox VE de dos nodos, creado y comprobado con `pvecm`.**

GNX levanta el laboratorio con la imagen `tailnet-proxmox` y deja que PVE
haga su trabajo. `host check` verifica el host; `create` deja la semilla
`pve-a` y publica 8006; `join` une `pve-b`; `quorum` lee `pvecm status` en
cada uno y sale 0 solo si ambos confirman quorum. Una invitación con la
huella del certificado permite que el segundo nodo se una sin fijar la IP
de la semilla.

```sh
node cli/gnx.mjs host check
node cli/gnx.mjs cluster create
node cli/gnx.mjs cluster invite > invite.txt
node cli/gnx.mjs cluster join --invite "$(cat invite.txt)"
node cli/gnx.mjs cluster quorum
```

`cluster up` hace `create` + `join` de una vez; el CI lo usa como atajo,
no es un segundo camino.

```text
pve-a ───── Corosync ───── pve-b
   └──── pvecm status en ambos ────┘
```

Dos nodos · quorum desde ambos · 13 pruebas · ~1m30s en CI.

## Host

El laboratorio corre en un host Linux x86-64; es el primer setup y la
pestaña es un cliente. La referencia es Ubuntu 24.04 con Docker Engine,
Compose v2, `/dev/fuse` y Node 24 o posterior. En Windows o macOS hace falta
una VM Linux: PVE no se ejecuta nativo. La entrada web sigue el patrón
`https://{ui}.kernel.gnx`; el primer nodo usa `pve1`.

`node cli/gnx.mjs host check` verifica lo anterior y advierte si
`pve1.kernel.gnx` no resuelve.

## Comandos

| Comando | Qué hace |
| --- | --- |
| `host check` | Verifica Linux, Docker, Compose y `/dev/fuse` |
| `cluster create` | Crea la semilla `pve-a` y su clúster |
| `cluster up` | Atajo de `create` + `join` para CI |
| `cluster status` | Estado JSON de los dos nodos; sale 1 sin quorum |
| `cluster quorum` | `pvecm status` en cada nodo; sale 1 sin quorum |
| `cluster invite` | Emite una invitación `gnx1.…` |
| `cluster join --invite TOKEN` | Une el otro nodo y verifica la huella |
| `cluster join --url URL --fingerprint PIN` | Igual, con el descriptor por HTTPS |
| `cluster stop` | Detiene sin borrar volúmenes |
| `cluster down` | Elimina contenedores y volúmenes de este laboratorio |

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

## Una entrada 8006

El panel se sirve una sola vez, desde `pve-a`. El laboratorio publica 8006
en `127.0.0.1:8006`; `pve-b` no publica nada: su `pveproxy` queda en la red
interna y `pve-a` lo alcanza para gestionar ambos nodos. `pve-a` se conecta
además a una red de entrada (`edge`), porque Docker no publica puertos de
un contenedor que solo está en una red `internal`. La liga es
`https://{ui}.kernel.gnx`; por defecto, `https://pve1.kernel.gnx`, que
termina en el 8006 de `pve-a`. Sin ingress, el acceso directo es
`https://pve1.kernel.gnx:8006` o `https://127.0.0.1:8006`.

El bind es loopback; para la tailnet se ajusta en Compose. Un ingress local
con CA propia evita el aviso del navegador y no cambia el puerto real.

## Verificación

`node --test` cubre identidad, invitación, estado, host, espera acotada y
TLS con un certificado real. El workflow [`PVE lab`](.github/workflows/pve-lab.yml)
crea la semilla, repite `create`, emite y valida una invitación, une
`pve-b`, repite `join`, comprueba quorum desde ambos y verifica que solo
`pve-a` publica 8006. La aceptación es un clúster real con dos miembros y
`Quorate: Yes`, no un manifiesto.

## Límites

- PVE no se ejecuta en una pestaña ni en WebAssembly: necesita un
  contenedor Linux privilegiado con `/dev/fuse`.
- No crea invitados, HA ni migraciones; no adopta nodos existentes.
- Corosync es la autoridad del quorum. Kubernetes y las pestañas, cuando
  lleguen, solo presentan ese estado.
- La pestaña es la consola de un nodo; el nodo es el contenedor. Cerrar la
  pestaña no cambia el quórum.
- El objetivo son dos nodos. Con uno no hay quorum; no se añade un tercero
  para la demo.

La pestaña «Nuevo clúster» está propuesta, no implementada. El camino
**host → semilla → unión → vista** está en
[`docs/propuesta-pestana-cluster.md`](docs/propuesta-pestana-cluster.md).

## Licencia

GPL-2.0-or-later. La espera acotada se adaptó de Tabernetes (MIT); la copia
de referencia y su procedencia están en
[`third_party/tabernetes/`](third_party/tabernetes/). La imagen de PVE es
el contenedor publicado de `tailnet-proxmox`, fijado por digest; PVE y
`pvecm` pertenecen a Proxmox Server Solutions.
