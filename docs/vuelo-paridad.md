<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# Vuelo · Alcance de paridad

Vuelo es la sesión Debian en la pestaña de Quetzal. Su identidad usa un
planeador ámbar, el vocabulario **Sesión**, **Consola**, **Disco** y **Salida
privada**, y distingue la aplicación pública de la red privada del invitado.
El kernel y Ghostty conservan sus nombres técnicos. El escritorio nativo de
Quetzal y el panel PVE siguen en sus rutas actuales.

Inventario de comportamiento de
[`oaleynik/unkernel-tailcat@10d8632`](https://github.com/oaleynik/unkernel-tailcat/tree/10d86321ea4a3a35112878695bfb0752bddb44c3).
Las filas pendientes son parte del alcance mínimo de paridad.

| Área | Funcionalidad de paridad y criterio de cierre | Vuelo 0.1 |
| --- | --- | --- |
| Sesión | Detectar JSPI y aislamiento; explicar por qué no se puede arrancar. | Implementado |
| Sesión | Arrancar Debian 13 ARM64 con `unkernel.wasm` y observar `uname -a` dentro de la pestaña. | Implementado |
| Sesión | Mostrar progreso, estado, salida normal, fallos, reinicio y apagado. | Implementado |
| Sesión | Elegir imagen verificada, ejecución en worker cuando sea compatible y mostrar el límite de CPU. | Pendiente: imagen Debian fija y ejecución inline |
| Sesión | Mostrar RAM, CPU y tiempo activo; añadir estado JIT, modo de ejecución y tráfico. | Parcial: RAM, CPU, tiempo activo y JIT |
| Consola | Ghostty, colores Tokyo Night, entrada interactiva, ajuste al tamaño, limpieza. | Implementado |
| Consola | Alternar mensajes del kernel; atajos de diagnóstico; comando de inicio opcional tras el arranque. | Implementado |
| Disco | Descargar Debian verificado y montar `debian.erofs` de solo lectura mediante rangos HTTP. | Implementado para el servidor local |
| Disco | Disco escribible IndexedDB; apagar, recargar y recuperar `/data`; reinicio y borrado explícito. Validar también persistencia de paquetes. | Implementado el disco; la paridad de paquetes queda por verificar |
| Disco | Seleccionar sesión temporal o persistente. Montar un espacio de ejemplo por 9P. | Implementado |
| Salida privada | Configurar dirección corta o completa, conectar, cancelar y volver a conectar. Mostrar errores y modo activo. | Pendiente |
| Red | Conservar los tres modos: sin red, salida privada y relay Wisp explícito configurable. Sin cambio silencioso de modo. | Implementado «sin red»; otros modos pendientes |
| Cliente Rust/Wasm | Sustituir `tailcat-bridge/wasm/main.go`: identidad de sesión, intercambio interoperable con Tailcat, DERP, timeout y cierre. | Pendiente |
| Cliente Rust/Wasm | DNS A por UDP con timeout, fallback entre resolutores configurados y distinción de NXDOMAIN. TCP con lectura/escritura, contrapresión, media clausura y liberación de conexiones. | Pendiente |
| Nodo Rust nativo | Sustituir `tailcat-bridge/exitnode/main.go`: sesión efímera, dirección completa, selección DERP, reenvío TCP/UDP, logging de conexiones y apagado limpio. | Pendiente |
| Interoperabilidad | Probar cliente Rust con exit node oficial y cliente oficial con nodo Rust antes de afirmar compatibilidad. WireGuard por sí solo no cubre direccionamiento, descubrimiento ni DERP. | Pendiente |
| Servidor local | Servir UI y Wasm localmente; COOP/COEP/CORP, `HEAD`, `206` y rangos inválidos. | Implementado en el servidor Rust |
| Publicación opcional | Worker Rust + Static Assets/R2 con entrega de imágenes y Wasm, rangos, MIME, ETag, caché y mapa DERP del mismo origen. | Worker compilable; falta probar el despliegue |
| Construcción | Fijar artefactos, empaquetar con lockfiles y eliminar el paso de compilación Go cuando ambos extremos Rust pasen interoperabilidad. | Parcial: consola y sesión construibles; sin módulo de red todavía |

En el cliente de red, conservar las operaciones DNS y TCP como contrato de
`unkernel/web`, sin exponer nombres del puente upstream a la interfaz.
Una dirección Tailcat contiene material de acceso: introducirla en la
sesión, sin incluirla en URL, registros del servidor ni artefactos públicos.
El modo Wisp se selecciona de forma explícita.

## Publicación opcional

Después de compilar el sitio con `npm --prefix web run build`, configura la
cuenta y el bucket de R2 en `web/edge/wrangler.toml`. Con una sesión de
Wrangler autorizada y `worker-build` instalado:

```sh
cargo install worker-build --locked
cd web/edge
npx wrangler r2 object put quetzal-vuelo/images/debian.erofs \
  --file ../dist/images/debian.erofs --remote
npx wrangler deploy
```

El bucket `quetzal-vuelo` debe existir. R2 entrega Debian sin meterlo en el
bundle. El Worker reserva `/vuelo/runtime/transport.wasm` para el futuro
cliente de red; la vista previa aún no solicita ese módulo.
