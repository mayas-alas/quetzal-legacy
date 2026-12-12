<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# GNX

GNX levanta un clúster **Proxmox VE real** de dos nodos con la imagen
[`tailnet-proxmox`](https://github.com/mayas-alas/tailnet-proxmox) y lo
opera con las herramientas nativas de PVE. Un comando crea el laboratorio,
otro comprueba quorum y una invitación permite unir otro nodo del mismo
laboratorio sin fijar IP ni dominio: lleva la identidad del clúster y la
huella SHA-256 del certificado, y el nodo que se une la verifica contra el
certificado que ve.

No hay una simulación de PVE en el camino crítico: `pvecm` crea la
membresía, Corosync calcula el quorum y `pvecm status` lo confirma en cada
nodo. Lo que la CLI añade es reproducibilidad, identidad y una unión que no
depende de una dirección fija.

## Qué funciona hoy

| Capacidad | Estado | Evidencia |
| --- | --- | --- |
| Laboratorio de dos nodos con la imagen fijada por digest | Verificado en CI | `PVE lab` levanta `pve-a` y `pve-b` en Linux x86-64 |
| Membresía con `pvecm create` y `pvecm add` | Verificado en CI | Dos nodos y `Quorate: Yes` desde ambos |
| Identidad única por laboratorio (128 bits) | Probado | `.gnx/lab.json`; nombre PVE `gnx-xxxxxx` y proyecto Compose derivados |
| Invitación portátil `gnx1.…` con semilla y huella | Probado | Ida y vuelta, rechazo de campos alterados y de huellas inválidas |
| Unión sin IP fija | Verificado en CI | El nodo resuelve la semilla en el arranque y comprueba la huella desde su vista |
| Quorum por CLI con código de salida | Verificado en CI | `gnx cluster quorum` lee `pvecm status` en cada nodo y devuelve `ok` |
| Arranque por HTTPS con pin | Probado | Verifica el certificado antes de leer la respuesta; rechaza `http://` |
| Repetición segura de `up` | Verificado en CI | No recrea el clúster ni duplica la membresía |

Medición: la corrida completa del laboratorio tarda alrededor de **1 min 30 s**
en `ubuntu-24.04` (2026-12-12), incluido el arranque de los dos contenedores.

## Requisitos

- Linux **x86-64** con Docker Engine y Compose v2.
- `/dev/fuse` disponible.
- Node 24 o posterior.
- Para KVM (invitados, no membresía): `/dev/kvm` en el host.

## Uso

```sh
node cli/gnx.mjs cluster up        # crea o retoma el laboratorio
node cli/gnx.mjs cluster status    # estado JSON; sale 1 sin quorum
node cli/gnx.mjs cluster quorum    # pvecm status en cada nodo; sale 1 sin quorum
node cli/gnx.mjs cluster invite    # imprime una invitación gnx1.…
node cli/gnx.mjs cluster join --invite "$(cat invitacion.txt)"
node cli/gnx.mjs cluster stop      # detiene sin borrar volúmenes
node cli/gnx.mjs cluster down      # elimina solo este laboratorio
```

`up` crea `.gnx/lab.json` la primera vez y lo reutiliza después. El archivo
guarda la identidad, el nombre del clúster y los nodos; está ignorado por
git. El laboratorio usa dos contenedores privilegiados en una red interna
(`172.28.253.0/24`) y volúmenes separados para la base de datos de PVE. No
publica el panel ni adopta nodos externos.

## Identidad e invitación

Un laboratorio nuevo recibe 128 bits aleatorios, codificados en 26
caracteres. De ahí salen:

- el nombre del clúster PVE, `gnx-` más seis caracteres (válido para PVE y
  de 15 caracteres o menos);
- el proyecto Compose, `gnx-` más ocho caracteres;
- la invitación, que además lleva el nodo semilla y su huella SHA-256.

La invitación es la forma compacta (base64url, prefijo `gnx1.`) de este
objeto; el `id` y la huella completos no se abrevian en una invitación real:

```json
{ "v": 1, "id": "7ep6e9…", "cluster": "gnx-7ep6e9",
  "seed": "pve-a", "fingerprint": "AA:…" }
```

La semilla se guarda como **nombre**, no como IP. Si el dominio cambia, se
emite otra invitación con el mismo identificador y la misma huella; la
unión resuelve el nombre en ese momento. `join` vuelve a leer el
certificado desde el nodo que se une y se niega si no coincide con la
invitación. Cuando la semilla es local, usa una contraseña efímera por
stdin y vuelve a bloquear el acceso de root al terminar.

## HTTPS y pin

Un cliente puede recibir el mismo descriptor por HTTPS:

```sh
node cli/gnx.mjs cluster join --url https://pve-a.example.net/gnx/lab.json \
  --fingerprint SHA256:AA:BB:…
```

`src/trust.mjs` comprueba la huella del certificado TLS **antes de leer la
respuesta**; una URL `http://`, una huella distinta o un cuerpo demasiado
grande se rechazan. El documento es el mismo objeto
`{v, id, cluster, seed, fingerprint}` de la invitación. Servir ese
documento queda fuera de este corte.

## Cómo se verifica

`node --test` cubre identidad, invitación, lectura de estado, espera
acotada y verificación TLS con un certificado real de prueba. El workflow
[`PVE lab`](.github/workflows/pve-lab.yml) hace lo siguiente sobre la
imagen real:

1. crea el clúster y repite `up`;
2. emite y valida una invitación;
3. comprueba quorum con `gnx cluster quorum`;
4. verifica la huella de la invitación contra el nodo ya unido;
5. elimina solo su laboratorio efímero.

La aceptación no es un manifiesto ni un smoke test: es un clúster con dos
miembros y quorum nativo observado desde cada nodo.

## Límites explícitos

- **No** ejecuta PVE dentro de una pestaña ni de WebAssembly. PVE necesita
  un contenedor Linux privilegiado con `/dev/fuse`; los invitados necesitan
  KVM.
- **No** crea invitados QEMU/LXC, HA ni migraciones en este corte.
- **No** adopta un nodo existente ni reemplaza una membresía parcial.
- **No** usa Kubernetes para decidir el quorum. Kubernetes y las pestañas
  son presentación y orquestación; Corosync sigue siendo la autoridad.
- Las pestañas que levanten otros nodos están delegadas y no forman parte
  de la aceptación actual.

## Estructura

```text
cli/gnx.mjs          la CLI
src/lab.mjs          identidad, invitación y persistencia
src/pve.mjs          Compose, pvecm, estado y quorum
src/trust.mjs        HTTPS con huella fijada
lab/compose.yaml     dos nodos, red interna y volúmenes
test/                pruebas con node:test
third_party/         Tabernetes como referencia (MIT) y su procedencia
```

## Siguiente capa

La propuesta para una pestaña **Nuevo clúster** que presente el panel
8006 y el estado del clúster está en
[`docs/propuesta-pestana-cluster.md`](docs/propuesta-pestana-cluster.md).
Resume qué se puede reutilizar de Kubewasm, qué no puede ejecutar PVE y
cómo se mantiene separada la autoridad de Corosync.

## Licencia y terceros

GNX se distribuye bajo GPL-2.0-or-later. La espera acotada se adaptó de
[Tabernetes](third_party/tabernetes/wait.mjs) (MIT) y su copia de
referencia conserva licencia y procedencia en
[`third_party/tabernetes/PROVENANCE.md`](third_party/tabernetes/PROVENANCE.md).
La imagen de PVE es el contenedor publicado de `tailnet-proxmox`, fijado
por digest; PVE y `pvecm` pertenecen a Proxmox Server Solutions.
