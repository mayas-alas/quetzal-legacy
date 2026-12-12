<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# GNX: primera prueba de Linux en Wasmtime

El escritorio GNX parte de [`unkernel-rs`][unkernel], la plantilla Rust que
hospeda el kernel `unkernel` en Wasmtime. La interfaz toma de
[Tabernetes](https://tabernet.es/) la idea de topología, estado de nodos,
tiempo de arranque y actividad reciente. Sus datos provienen del invitado y
del clúster PVE local.

| Entrada | Servicio |
| --- | --- |
| `https://kernel.gnx` | Redirige a `https://kernel.gnx:8006`, el panel real de `pve-a`. El clúster tiene `pve-a` y `pve-b`; solo el primero publica 8006. |
| `https://ui.kernel.gnx` | Escritorio GNX: topología, quórum, actividad y diagnóstico del invitado Linux. |

PVE sigue ejecutándose en OCI sobre el host Linux, con `pvecm` como
autoridad del quórum. El Linux de la terminal es otro entorno: arranca en
Wasmtime y no es un nodo del clúster. No se porta la CLI ni se cambia el
flujo `create` → `join` para esta prueba.

## Escritorio GNX

Desde la raíz del repositorio:

```sh
cargo run --locked --release
```

Abre `http://127.0.0.1:8787`. `/api/status` presenta la sesión y una lectura
periódica de `node cli/gnx.mjs cluster quorum`. Si el laboratorio falta o
falla, la UI muestra «sin lectura». El tiempo mostrado es el arranque medido
de `unkernel`, no el tiempo de arranque de los nodos PVE. La consola ejecuta
`uname -a`, `uptime` y `cat /etc/os-release` en el Linux invitado.

## Smoke test de la plantilla original

Desde la raíz de Quetzal, con Rust 1.95 o posterior, clona el proyecto en
un directorio vecino. La revisión conserva su `Cargo.lock` y sus licencias
MIT/Apache-2.0. El kernel que descarga pertenece a `pithings/unkernel`
(GPL-2.0-only) y su bundle está fijado y verificado por upstream.

```sh
git clone https://github.com/NJannasch/unkernel-rs.git ../unkernel-rs
git -C ../unkernel-rs checkout --detach 14241a3b55d79fe149efcfc9d20ea2434782373f
cargo run --manifest-path ../unkernel-rs/Cargo.toml --locked --release \
  --example catch_me_if_you_can -- --no-net
```

Con el escritorio GNX detenido, abre `http://127.0.0.1:8787` y ejecuta `uname -a` en la terminal de la
página. Debe responder el Linux invitado. El ejemplo usa un espacio de
trabajo desechable; `--no-net` deja al invitado sin acceso a la red. La
primera ejecución puede descargar los artefactos desde el host.

Para aplicar solo la marca GNX, detén el ejemplo, aplica el parche y repite
el comando `cargo run`:

```sh
git -C ../unkernel-rs apply --unidiff-zero "$PWD/lab/unkernel-brand.patch"
```

## Las dos entradas HTTPS

Para un laboratorio en el mismo host, resuelve `kernel.gnx` y
`ui.kernel.gnx` a `127.0.0.1` y arranca Caddy con `lab/Caddyfile`:

```sh
caddy run --config lab/Caddyfile --adapter caddyfile
```

Caddy usa una CA local para HTTPS en 443. Para confiar en ella, importa
`pki/authorities/local/root.crt` del directorio de datos de Caddy al almacén
del navegador. El panel en 8006 conserva su certificado de PVE.
Si ya hay un Caddy en 443, integra los dos sitios en
ese servidor en lugar de arrancar otro en el mismo puerto. La terminal
queda en loopback, con el invitado sin red.

La prueba queda cerrada cuando la UI devuelve `uname -a` desde el invitado,
`kernel.gnx` lleva al panel de PVE y `gnx cluster quorum` comprueba los dos
miembros desde ambos nodos.

[unkernel]: https://github.com/NJannasch/unkernel-rs/tree/14241a3b55d79fe149efcfc9d20ea2434782373f
