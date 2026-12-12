<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# Quetzal en Rust: Linux en Wasmtime, OCI para PVE y la vista del clúster

**Propuesta · 12 de diciembre de 2026 · sin implementación**

La pestaña deja de ser una página que observa contenedores y pasa a ser una
sesión Linux real, arrancada por un binario Rust. El clúster sigue siendo PVE
real: la sesión Wasm no sustituye al nodo, lo presenta y lo manda.

## La decisión, en una frase

Un demonio Rust nativo (`gnxd`) hospeda un Linux real en Wasmtime para la
sesión y la ventana de log, habla OCI para arrancar los dos nodos PVE y sirve
`https://pve1.kernel.gnx` con el quórum leído de `pvecm` y la liga que arranca
y une al segundo nodo. **La sesión Wasm es la ventana; el nodo es el
contenedor.**

## Lo que `unkernel-rs` sí y no hace

`unkernel-rs` hospeda `unkernel.wasm`: Linux compilado a WebAssembly, sobre
Wasmtime, sin Node, sin JSPI, sin KVM, sin Docker y sin root. Datos verificados
en su README y `Cargo.toml` (v0.12.0):

| Hecho | Dato |
| --- | --- |
| Invitado | `unkernel v0.3.0-261130-3ef745b`, Alpine 3.24.4 / Linux 7.3.4+ |
| Host | Wasmtime 48, Rust 1.95, edición 2024 |
| Arranque | ~185 ms; 51–73 MiB de RSS |
| Userland | `aarch64` emulado con Cranelift |
| OCI | imágenes `linux/arm64`, sin daemon, SHA-256 por capa |
| Límites OCI | 128 capas, 512 MiB por capa, 2 GiB comprimidos, 4 GiB decodificados |
| Licencias | librería MIT/Apache-2.0; `unkernel.wasm` GPL-2.0-only |

Lo que **no** hace: no ejecuta `amd64`, no da privilegios, no expone
`/dev/fuse`, no arranca systemd de PVE ni módulos del kernel. La imagen
`tailnet-proxmox` es `amd64`, privilegiada, con systemd y `/dev/fuse`. Por eso
PVE no entra en el invitado, ni siquiera si se compilara una imagen `arm64`:
seguiría faltando el resto.

| Pieza | Dónde corre | Por qué |
| --- | --- | --- |
| Sesión, terminal y ventana de log | Wasmtime (`unkernel-rs`) | Linux real, aislado, sin privilegios |
| Rutina GNX (identidad, huella, quórum) | Rust nativo en el host | Habla con el runtime OCI y con PVE |
| Nodos PVE | OCI en el host | `amd64`, privilegiado, `/dev/fuse`, 8006 |

Wasmtime no lanza procesos del host. El puente lo hace `gnxd`, nunca el
invitado. Si el invitado necesita algo del host, lo pide por un socket
explícito; no hereda el de Docker.

## Arquitectura

```text
navegador
  https://pve1.kernel.gnx            (443, TLS propio)
        │ HTTP · SSE · WebSocket
        ▼
  gnxd  (Rust nativo, host Linux; único con acceso a Docker)
   ├── gnx-view   estático + xterm.js + ventana de log
   ├── gnx-wasm   unkernel-rs ──► Linux aarch64 en Wasmtime (PTY)
   ├── gnx-core   identidad, invitación, huella TLS, quórum
   └── gnx-oci    Compose hoy; youki/crun después
        ├── pve-a  amd64, privilegiado, /dev/fuse, 8006 → 127.0.0.1
        └── pve-b  amd64, interno, sin puertos publicados
```

Crates del primer corte:

```text
crates/
  gnx-core/   identidad, invitación, huella, parseo de pvecm, tipos
  gnx-oci/    trait OciRuntime + adaptador Compose
  gnx-wasm/   unkernel-rs: boot, exec, PTY, shutdown
  gnxd/       axum + rustls + SSE/WS; une las tres piezas
  gnx-cli/    CLI nativa y objetivo wasm32-wasip2 (cliente)
  gnx-view/   HTML/JS estático, servido por gnxd
```

Fronteras que no se cruzan:

- El invitado Wasm no tiene el socket de Docker ni privilegios del host.
- `gnxd` es el único componente privilegiado; el invitado no lo es.
- El navegador no vota ni es miembro de Corosync. Cerrar la pestaña no
  cambia la membresía.
- El quórum se lee de `pvecm status` en cada nodo. No se simula ni se deduce
  del estado de los contenedores.

## Parte 0 · Inventario y contrato de paridad

Antes de escribir Rust, congelar lo que ya funciona. El laboratorio actual es
la referencia: `gnx-sb8a08`, dos nodos, quórum desde ambos, 8006 solo en
`pve-a`, login `root@pam` con ticket 200.

- `.gnx/lab.json` es la identidad: 128 bits, nombre `gnx-xxxxxx`. No se rota
  ni se reescribe para «arreglar» un laboratorio.
- La invitación `gnx1` conserva su forma: `v`, `id`, `cluster`, `seed`,
  `fingerprint`. No se cambia el formato sin una versión nueva.
- Los JSON de `cluster status` y `cluster quorum` conservan campos y códigos
  de salida. La CLI Rust se compara contra la Node, no contra una idea.
- La spec de nodo conserva: digest fijado, `privileged`, `/dev/fuse`,
  `shm_size`, `NETWORK=N`, `REQUIRE_KVM=N`, volúmenes de clúster y de
  `/etc/corosync`, redes `corosync` (interna) y `edge` (entrada), y
  `restart: unless-stopped`.
- Se conservan las tres causas que costaron el CI: la red `internal` no
  publica puertos, el `authkey` vive fuera de `/etc/pve`, y `pve-a` resuelve
  su propia IP por `edge` si no se usa el alias `pve-a.corosync`.

Cierre de la parte: fixtures de `pvecm status`, de la API de PVE y del
`lab.json` real, más una tabla campo a campo Node ↔ Rust.

## Parte 1 · Aterrizar Linux en Wasmtime

Objetivo: una sesión Linux real, sin Node ni Docker, controlada desde Rust.

- Añadir `unkernel-rs = "=0.12.0"` a `gnxd` y envolverlo en un módulo
  `gnx-wasm` con una API pequeña: `boot`, `exec`, `pty`, `shutdown`, `info`.
- Fijar el artefacto: `UNKERNEL_RS_BUNDLE_SHA256`, caché explícita y
  `unkernel-rs fetch` en CI. Nada de descargar «la última» en cada arranque.
- No usar `serve` como protocolo interno del producto: es NDJSON para agentes
  y cambia con la versión. `gnxd` llama a la librería.
- La PTY se sirve por WebSocket; la salida se guarda en un buffer circular con
  origen y hora.
- Aceptación:
  - `uname -a` del invitado dice Linux 7.3.4+ `aarch64`.
  - Arranque en caliente menor a 1 s; RSS del host menor a 100 MiB.
  - Sin `node` en el árbol de procesos y sin `/var/run/docker.sock` visible
    desde el invitado.
  - `gnxd` arranca y apaga la sesión sin dejar el proceso vivo.

Riesgo asumido: el invitado no ve Docker ni puede ejecutar PVE. La sesión no
lo intenta; para eso está `gnx-oci`.

## Parte 2 · OCI para los nodos PVE

Objetivo: arrancar `pve-a` y `pve-b` desde `gnxd`, con la misma imagen fijada
por digest y las mismas garantías.

Interfaz única, para que el runtime sea reemplazable:

```rust
trait OciRuntime {
    async fn ensure(&self, spec: &NodeSpec) -> Result<NodeId>;
    async fn exec(&self, node: &NodeId, cmd: &[&str]) -> Result<Output>;
    async fn status(&self, node: &NodeId) -> Result<NodeStatus>;
    async fn port(&self, node: &NodeId, port: u16) -> Result<Option<SocketAddr>>;
    async fn stop(&self, node: &NodeId) -> Result<()>;
}
```

- **2a · Compose (primer corte).** Un adaptador que ejecuta el mismo
  `docker compose --project-name gnx-<id> -f lab/compose.yaml` que hoy. Es
  feo, pero es paridad exacta y no pone en riesgo el laboratorio que ya pasa.
- **2a′ · Docker Engine API.** Sustituir el shell por `bollard` contra
  `/var/run/docker.sock`, con etiquetas `gnx.lab` y `gnx.node`. Sin `docker`
  en el `PATH`, salida tipada y mejores errores.
- **2b · Runtime propio.** `youki` o `crun` + `oci-distribution` + `netavark`
  + cgroups. Solo después de que 2a′ pase los mismos asserts. Reimplementar
  Compose es el riesgo, no el objetivo.

Spec que no cambia entre 2a y 2b:

| Campo | `pve-a` | `pve-b` |
| --- | --- | --- |
| Imagen | `tailnet-proxmox@sha256:3da7…` | la misma |
| Privilegios | `privileged`, `/dev/fuse`, `shm_size: 1g` | igual |
| Red | `corosync` (interna, `.10`) + `edge` | solo `corosync` (`.11`) |
| Puertos | `127.0.0.1:8006:8006` | ninguno |
| Volúmenes | `a-cluster:/var/lib/pve-cluster`, `a-corosync:/etc/corosync` | `b-…` |
| Reinicio | `unless-stopped` | igual |

Aceptación: `pvecm status` en ambos con `Quorate: Yes` y `Nodes: 2`;
`docker port` (o la API) muestra 8006 solo en `pve-a`; `curl -k
https://127.0.0.1:8006/` responde 200; el ticket `root@pam` responde 200.

## Parte 3 · GNX core en Rust

Objetivo: paridad con la CLI Node, sin Node.

- Mismos tipos: `Lab`, `NodeSpec`, `Invite`, `Fingerprint`, `Quorum`.
- Identidad y nombre derivados igual que `src/lab.mjs`; el archivo
  `.gnx/lab.json` se comparte durante la transición.
- Invitación `gnx1` con `v`, `id`, `cluster`, `seed`, `fingerprint`.
- Huella TLS: se lee el certificado **desde el nodo que se une**, se compara
  con la invitación y se pasa a `pvecm add --fingerprint <AA:BB:…>`, como ya
  hace `src/pve.mjs`. La comprobación previa da el error claro; `--fingerprint`
  cierra el TOCTOU dentro de `pvecm`. Si no coincide, no se une.
- Contraseña efímera solo para el join del laboratorio, por stdin, y
  `passwd -l root` al terminar. Nunca en argumentos ni en logs.
- Comandos: `create`, `invite`, `join`, `status`, `quorum`, `stop`, `down`.
- Aceptación:
  - Los mismos JSON y códigos de salida que la CLI Node.
  - Una huella equivocada falla antes de `pvecm add`; una invitación de otro
    laboratorio no une.
  - El quórum se lee de `pvecm` en cada nodo y se contrasta con la API de
    membresía, como hoy.

Transición: la CLI Node sigue siendo la autoridad hasta que Rust pase los
mismos asserts en CI. Después se retira, no antes.

## Parte 4 · La vista en `https://pve1.kernel.gnx`

Objetivo: log en ventana, quórum real y la liga para arrancar el segundo PVE.

La vista toma el 443 de `pve1.kernel.gnx`; el 8006 sigue siendo el panel de
PVE. Son dos puertos del mismo nombre, no dos productos:

| URL | Qué sirve |
| --- | --- |
| `https://pve1.kernel.gnx` | vista GNX: sesión, log, quórum, liga de unión |
| `https://pve1.kernel.gnx:8006` | panel de PVE de `pve-a` |
| `https://pve1.kernel.gnx/join?t=<nonce>` | liga de un solo uso para arrancar y unir `pve-b` |

Rutas de `gnxd`:

```text
GET  /                  vista (HTML/JS, xterm.js)
GET  /api/status        lab, nodos, votos, quórum, huella, URLs
GET  /api/events        SSE: log y cambios de estado
POST /api/join          { token } → arranca pve-b y ejecuta el join
WS   /ws/terminal       PTY del invitado Wasm
```

- **Ventana de log.** Buffer circular con origen (`gnxd`, `wasm`, `pve-a`,
  `pve-b`) y hora. Muestra el `pvecm status` crudo y una tarjeta parseada.
  Nunca inventa un estado: si no hay lectura, dice «sin lectura».
- **Quórum.** Se consulta a ambos nodos; la vista muestra el de cada uno y
  marca el conjunto como listo solo si ambos coinciden en clúster, membresía
  y `Quorate: Yes`.
- **Liga de unión.** El botón pide a `gnxd` un nonce de un solo uso, con TTL
  corto. Al abrirlo, `gnxd` valida el nonce, arranca `pve-b`, comprueba la
  huella y ejecuta `pvecm add --fingerprint`. La liga no lleva la contraseña.
- **TLS.** Certificado propio generado con `rcgen` (ya es dependencia de
  `unkernel-rs`) y huella publicada; la invitación la lleva. Para desarrollo,
  `mkcert`; para CI, `curl -k --resolve`.
- **Alcance de red.** Escucha en `127.0.0.1:443` por defecto. Si se publica
  fuera de loopback, exige token; no se publica 8006 fuera de loopback.
- Aceptación:
  - `curl --resolve pve1.kernel.gnx:443:127.0.0.1 -k https://pve1.kernel.gnx/`
    devuelve 200 y el título de la vista.
  - El SSE emite una línea real de `pvecm` con hora y origen.
  - Un nonce válido deja dos nodos con quórum; reusarlo da 409; caducado, 410.
  - Cerrar el navegador no altera `pvecm status`.

Decisión de producto: la vista no embebe el panel de PVE en el primer corte;
lo enlaza en `:8006`. Embeberlo exige reverse-proxy de WebSocket y rutas
absolutas, y no aporta al MVP.

## Parte 5 · La CLI `.wasm`

Un binario WASI puro no puede abrir `/var/run/docker.sock` ni lanzar
`docker`. Por eso la CLI se parte en dos, con el mismo código de dominio:

- **`gnx` nativo (host).** Enlaza `gnx-core` y `gnx-oci`; es la autoridad y
  puede crear el laboratorio sin demonio.
- **`gnx.wasm` (`wasm32-wasip2`).** Cliente delgado de `gnxd` por HTTP:
  `status`, `quorum`, `invite`, `join`, `stop`. No toca Docker y no promete
  hacerlo.
- Mismos JSON y códigos de salida en ambos. Si `gnxd` no está, el wasm dice
  cómo arrancarlo; no finge estado local.
- Aceptación: `wasmtime run gnx.wasm -- quorum` devuelve el mismo JSON que
  `gnx cluster quorum` y sale 0 con dos nodos. `wasmtime run gnx.wasm --
  create` falla con un mensaje claro: esa operación es del host.

Esto conserva la idea de producto —CLI y escritorio en Wasm desde el Linux del
host— sin darle al Wasm capacidades que WASI no tiene.

## Parte 6 · Aceptación y CI

- `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test --locked`.
- Test de humo del invitado: `uname -a`, arquitectura `aarch64`, versión de
  kernel, RSS y ausencia de `node`/Docker.
- Test de laboratorio en Ubuntu 24.04: imagen por digest, dos nodos, quórum
  desde ambos, 8006 solo en `pve-a`, ticket 200, vista 200 en
  `pve1.kernel.gnx`, nonce de unión válido y reuso rechazado.
- El job Node actual sigue siendo el árbitro durante la migración. Se añade
  el job Rust en paralelo; cuando pase los mismos asserts, se retira Node.
- El banco local en WSL no es dependencia del producto: el CI corre en
  Ubuntu 24.04 y es el árbitro.
- Procedencia: `third_party/unkernel/PROVENANCE.md` con versión, SHA-256,
  origen y licencia. `upstream/` no se edita. Nuestro código sigue en
  GPL-2.0-or-later; la librería MIT/Apache y el kernel GPL-2.0-only se
  distribuyen como artefactos separados.

## Orden de ejecución

| Corte | Depende de | Cierra con |
| --- | --- | --- |
| 0 · Contrato | — | fixtures y tabla de paridad |
| 1 · Linux en Wasmtime | 0 | `uname` aarch64, RSS, sin Node |
| 2a · Compose | 1 | quórum en ambos y 8006 |
| 3 · Core Rust | 0 | JSON de paridad y huella |
| 4 · Vista | 2a + 3 | log real y liga de unión |
| 5 · CLI wasm | 3 + 4 | `quorum` desde Wasmtime |
| 6 · Retiro de Node | 2a + 3 + 5 | CI sin Node |

2a y 3 pueden ir en paralelo. La vista no empieza hasta que existan ambos.

## Riesgos

| Riesgo | Mitigación |
| --- | --- |
| La imagen PVE no cabe en Wasm | PVE por OCI en el host; el invitado no lo intenta |
| Wasmtime no lanza procesos | El puente es `gnxd`, nunca el invitado |
| `unkernel-rs` es 0.x y de un solo mantenedor | Versión exacta, `Cargo.lock`, `cargo audit`, artefacto con SHA |
| Emulación aarch64 lenta | El invitado es terminal y log; el trabajo pesado es nativo |
| Runtime OCI propio inmaduro | 2a Compose, 2a′ bollard, 2b youki solo tras paridad |
| `gnxd` con acceso a Docker es root-equivalente | Un solo componente privilegiado, mínimo y auditado; el invitado no |
| 443 exige privilegio | `CAP_NET_BIND_SERVICE` por systemd o 8443 en desarrollo |
| `kernel.gnx` no resuelve | Entrada en `hosts` o resolutor local; CI con `--resolve` |
| Fuga de la liga de unión | Nonce de un solo uso, TTL corto, sin contraseña, solo loopback |
| Huella TLS relajada | Comprobación previa + `pvecm add --fingerprint`; fallo cerrado |

## Fuera de alcance

- PVE dentro de Wasmtime o de una pestaña.
- Sustituir Corosync o simular votos.
- Tercer nodo, QDevice, HA, invitados y migraciones.
- Publicar 8006 o la vista fuera de loopback.
- Reescribir el kernel o `unkernel.wasm`.
- Escritorio gráfico completo; en el MVP, terminal y ventana de log. Un
  escritorio exigiría Xvfb + x11vnc + noVNC sobre `aarch64` emulado.

## Decisiones que faltan

1. **Runtime de la Parte 2:** Compose primero (recomendado), bollard después,
   youki al final. La alternativa es youki desde ya, con más riesgo.
2. **Dueño del 443:** la vista GNX en `pve1.kernel.gnx` y PVE en `:8006`
   (recomendado), o mover la vista a `gnx.kernel.gnx` y dejar `pve1` para PVE.
3. **Terminal:** PTY del invitado + pestaña de log del host (recomendado), o
   solo log del host. La PTY es la que justifica Linux en Wasmtime.
4. **CLI wasm:** cliente delgado de `gnxd` (recomendado) o solo CLI nativa.
   Un orquestador WASI puro no es viable.
5. **Retiro de Node:** tras paridad en CI (recomendado) o convivencia de una
   release completa.
