<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# GNX · Clúster PVE

El MVP de Quetzal levanta un laboratorio PVE de dos nodos con la imagen
`tailnet-proxmox`. La CLI usa `pvecm create` y `pvecm add`. La aceptación
requiere que **ambos nodos** reporten `pve-a` y `pve-b` en línea y quorum,
sin forzar votos ni desactivar la comprobación del certificado de unión.

Cada laboratorio tiene una **identidad única** de 128 bits. El nombre del
clúster PVE y el proyecto Compose derivan de ella, y una **invitación**
(`gnx1.…`) lleva esa identidad, el nodo semilla y la huella SHA-256 de su
certificado. La IP y el dominio no se fijan: el nodo que se une resuelve el
nombre de la semilla en el momento del arranque y lo compara con la huella.

El [preview anterior](https://github.com/mayas-alas/quetzal/tree/legacy-gnx-preview)
conserva Debian en Wasm, `--shell`, Memos y el escritorio. Este corte solo
cubre el laboratorio Linux local y la invitación para nodos que lleguen
después. Kubernetes, pestañas, PVE en el navegador, invitados QEMU/LXC, HA
y adopción de nodos externos quedan fuera; las pestañas que levanten otros
nodos quedan delegadas y no aportan votos a Corosync.

La [imagen publicada](https://github.com/mayas-alas/tailnet-proxmox/pkgs/container/tailnet-proxmox)
se usa por digest. Su CI acredita un nodo y KVM; el quorum de dos nodos
se prueba por separado aquí.

## Uso del laboratorio

En Linux **x86-64**, con Node 24 o posterior, Docker Engine, Compose v2
y `/dev/fuse` disponible:

```sh
node cli/gnx.mjs cluster up
node cli/gnx.mjs cluster quorum
node cli/gnx.mjs cluster invite > invitacion.txt
node cli/gnx.mjs cluster join --invite "$(cat invitacion.txt)"
node cli/gnx.mjs cluster stop
node cli/gnx.mjs cluster down
```

`up` crea `.gnx/lab.json` la primera vez y lo reutiliza después. Usa dos
contenedores privilegiados en una red interna (`172.28.253.0/24`) y
volúmenes separados para la base de datos de PVE. No publica el panel ni
adopta nodos externos. KVM no es necesario para comprobar la membresía:
este flujo no arranca invitados. `stop` conserva los contenedores y
volúmenes; `down` elimina solo el laboratorio de esa identidad.

`quorum` ejecuta `pvecm status` en cada nodo y sale con 1 si falta quorum,
si el número de miembros no es el esperado o si el nombre del clúster no
coincide. `status` devuelve además la vista JSON de `pvesh`.

`invite --host pve-a.example.net` publica ese nombre en lugar de `pve-a`;
la huella no cambia mientras el certificado del nodo no cambie. `join`
vuelve a leer la huella **desde el nodo que se une**, antes de invocar
`pvecm add`, y se niega si no coincide con la invitación. Si la semilla es
local y no se pasa `--password-stdin`, usa una contraseña efímera por
stdin y vuelve a bloquear el acceso de root al terminar.

## Arranque por HTTPS

Un cliente futuro puede recibir el mismo descriptor por HTTPS:

```sh
node cli/gnx.mjs cluster join --url https://pve-a.example.net/gnx/lab.json \
  --fingerprint SHA256:AA:BB:…
```

`src/trust.mjs` verifica la huella del certificado TLS **antes de leer la
respuesta**; una URL `http://` o una huella distinta no se aceptan. El
documento es el mismo objeto `{v, id, cluster, seed, fingerprint}` de la
invitación. Servir ese documento queda fuera de este corte.

## Comprobaciones

`node --test` cubre los identificadores, la invitación, la lectura de
estado, la espera hasta quorum y la verificación TLS con un certificado
real de prueba. El workflow **PVE lab** levanta la imagen real, crea el
clúster, repite `up`, comprueba quorum con la CLI de GNX y vuelve a
verificar la invitación contra el nodo ya unido. Después elimina solo su
laboratorio efímero.

La espera acotada se adaptó de [Tabernetes](third_party/tabernetes/wait.mjs)
y conserva su [licencia MIT](third_party/tabernetes/LICENSE). El agente y
la página de unión de Tabernetes están como referencia en
[`third_party/tabernetes/upstream`](third_party/tabernetes/PROVENANCE.md).
Las operaciones de membresía siguen siendo las de
[`pvecm`](https://pve.proxmox.com/pve-docs/pvecm.1.html).
