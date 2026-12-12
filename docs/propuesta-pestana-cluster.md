<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# Propuesta: pestaña «Nuevo clúster»

**Estado:** propuesta, sin implementación. **Fecha:** 12 de diciembre de 2026.

La capacidad ya existe: dos nodos PVE reales, membresía con `pvecm` y
quorum comprobado desde ambos. Lo que falta es una presentación que haga
visible esa capacidad: una pestaña que muestre el clúster, su quorum y el
panel de Proxmox en el puerto 8006. Esta propuesta separa esa presentación
de la autoridad del clúster y explica qué parte de Kubewasm se puede
reutilizar y cuál no.

## 1. Lo que ya está comprobado

- `gnx cluster up` crea el laboratorio y lo deja con dos miembros y quorum.
- `gnx cluster quorum` lee `pvecm status` en cada nodo y devuelve JSON con
  código de salida.
- La identidad del laboratorio es estable y la invitación lleva la huella
  del certificado.
- La imagen `tailnet-proxmox` se usa por digest y expone PVE en 8006 con
  TLS propio.

Nada de esto cambia con la pestaña. La pestaña **observa**; no crea votos
ni sustituye a Corosync.

## 2. Qué es Kubewasm y qué no es

Revisión fijada: `3a36c650b8d80ee94c47f07ff35d05a4916b8780` (28 nov 2026,
MIT). Es una aplicación React/Vite que, dentro de una pestaña:

- arranca **dos VMs Linux reales** sobre unkernel en WebAssembly;
- ejecuta binarios sin modificar de Kubernetes v1.31.4: `etcd`,
  `kube-apiserver`, `kube-controller-manager`, `kube-scheduler` y
  `kubectl`;
- usa **KWOK v0.8.0** para simular nodos y kubelets, no un runtime de
  contenedores;
- ofrece topología, inspector de objetos, visor de logs, terminal xterm,
  laboratorios y un puente TCP local `127.0.0.1:16443` hacia el
  apiserver de la pestaña, disponible con el servidor de desarrollo.

Lo importante para GNX: **KWOK simula nodos; no ejecuta imágenes**. Por
tanto Kubewasm no puede ejecutar el contenedor de Proxmox ni servir 8006
por sí mismo. Tampoco sobrevive al cierre de la pestaña.

## 3. Restricción decisiva

Proxmox VE necesita un contenedor Linux privilegiado, `/dev/fuse` y, para
invitados, `/dev/kvm`. Eso no existe dentro de una VM wasm. En consecuencia:

- **8006 siempre lo sirve la imagen real** en un host Linux, hoy con
  Compose y más adelante, si se aprueba, con Kubernetes.
- La pestaña **nunca** presenta un nodo simulado como miembro de Corosync.
- El quorum que muestra la pestaña es el que devuelve `pvecm`, no el estado
  de KWOK.

## 4. Arquitectura propuesta

```text
Host Linux x86-64
┌───────────────────────────────────────────────────────────────┐
│ pve-a (:8006 TLS) ◄──── Corosync ────► pve-b (:8006 TLS)      │
│        ▲                                     ▲                │
│        └──── gnx cluster quorum / invite ────┘  (autoridad)   │
└────────┬──────────────────────────────────────────────────────┘
         │ HTTPS 8006, huella fijada
┌────────▼──────────────────┐      ┌────────────────────────────┐
│ Pestaña «Nuevo clúster»   │ lee  │ k3s (fase 3, opcional)     │
│ topología · quorum · 8006 │◄────►│ Pods tailnet-proxmox       │
│ UI adaptada de Kubewasm   │ API  │ Service/Ingress :8006      │
└───────────────────────────┘      └────────────────────────────┘
```

Hay tres modos, y la interfaz debe etiquetarlos sin ambigüedad:

| Modo | Qué muestra | Autoridad |
| --- | --- | --- |
| **Real** | Nodos PVE, votos, quorum, huella y enlace a 8006 | `pvecm` |
| **Supervisado** (fase 3) | Pods y Services reales de k3s que alojan el laboratorio | Kubernetes + `pvecm` |
| **Simulado** | Nodos y pods KWOK de Kubewasm, para explicar conceptos | Ninguna; solo demo |

## 5. Fases y aceptación

### Fase 1 — Consola real, sin dependencias nuevas

Un comando `gnx cluster console` sirve una página de solo lectura en
`127.0.0.1` con los datos de `gnx cluster quorum` y un botón que abre
`https://<semilla>:8006` después de verificar la huella.

- Página sin build: HTML/CSS/JS servidos por Node, sin React ni Kubewasm.
- Endpoints de solo lectura; ninguna operación de escritura sobre PVE.
- Muestra identidad, nombre, nodos, votos, quorum, huella y hora de la
  última consulta.
- Prueba con datos sintéticos y un paso de CI que consulta la página real.

**Aceptación:** con el laboratorio en marcha, la página muestra dos nodos y
`quorum: yes`; si un nodo cae, lo muestra y el comando sale distinto de 0.
El enlace abre el panel real en 8006 con la huella anunciada.

### Fase 2 — Pestaña visual adaptada de Kubewasm

Se importa Kubewasm como referencia fijada, con procedencia y licencia,
igual que Tabernetes. Se reutilizan sus piezas visuales:

| Pieza | Uso |
| --- | --- |
| `src/components/TopologyMap.tsx` | tarjetas de nodos y enlace Corosync |
| `src/components/ResourceExplorer.tsx` | lista de nodos y servicios |
| `src/components/ObjectInspector.tsx` | detalle de un nodo |
| `src/components/LogViewer.tsx` | salida de `pvecm status` |
| `src/components/TerminalPane.tsx` | terminal xterm opcional |
| `src/styles/tui.css` | lenguaje visual |
| `scripts/vite-tcp-bridge.ts` | puente TCP↔WebSocket, acotado a loopback |

`src/vm/cluster-manager.ts` **no** se reutiliza tal cual: está acoplado a
las dos VMs de la pestaña. Se sustituye por un adaptador que lee el JSON
del laboratorio real y, en la fase 3, la API de k3s.

- Dos fuentes de datos con etiqueta visible: `real` y `simulado`.
- El modo simulado conserva KWOK y no puede declarar quorum de PVE.
- Build reproducible; sin binarios de Kubernetes en el repositorio.

**Aceptación:** `npm run build` pasa; el modo real muestra los dos nodos
PVE y el quorum de la CLI; el modo simulado se identifica como tal en
pantalla y en el JSON.

### Fase 3 — Kubernetes supervisa el laboratorio

Un k3s de un solo nodo en el host ejecuta el mismo contenedor de
`tailnet-proxmox` como StatefulSet privilegiado:

- dos Pods con nombres estables (`pve-a`, `pve-b`);
- `securityContext.privileged`, `/dev/fuse` y, si hay KVM, `/dev/kvm`;
- volúmenes persistentes para `/var/lib/pve-cluster` y `/var/lib/vz`;
- Service interno y proxy TLS con huella para 8006;
- la pestaña lee la API real de k3s, no la de KWOK.

**Aceptación:** dos Pods `Ready`, membresía y quorum nativo desde ambos,
8006 accesible por el Service con TLS verificado y la pestaña mostrando
objetos reales de Kubernetes. La prueba KVM se separa y solo corre donde
`/dev/kvm` existe.

**Riesgo a validar primero:** Corosync y el almacenamiento de PVE dentro de
la red de k3s. Si no se comporta igual que en Compose, se conserva Compose
como runtime autorizado y Kubernetes queda como presentación.

### Fase 4 — Pestañas como nodos de presentación

Una pestaña puede unirse como nodo KWOK del clúster de presentación para
visualizar «otros dos nodos». Eso **no** le da voto en Corosync. La
pestaña que aloje un PVE real necesitará su propio host Linux y su propia
invitación; el contrato ya está en `gnx1.…`.

## 6. El puerto 8006

El panel es la parte más valiosa de la demostración y la más fácil de
romper. Reglas:

1. **Una sola entrada.** El host publica 8006 en la red interna o en la
   tailnet, nunca en Internet abierto.
2. **Huella anunciada.** La consola muestra la huella del certificado y el
   enlace solo se habilita si coincide con la leída ahora.
3. **Ventana nueva por defecto.** PVE no está pensado para `iframe`
   entre orígenes; incrustarlo exige proxy inverso y no se propone en la
   fase 1.
4. **Proxy con nombre propio (opcional).** Caddy u otro proxy con un
   certificado válido puede delante de 8006 para evitar el aviso del
   navegador; el proxy verifica el certificado de PVE y la consola fija la
   huella del proxy. Esto no cambia la autoridad del clúster.
5. **Rotación de certificado.** Si PVE regenera su certificado, la
   invitación anterior deja de servir; se emite otra. No se desactiva la
   verificación.

## 7. Seguridad

- La pestaña es de solo lectura; no recibe contraseñas de PVE ni de root.
- El puente TCP y la consola escuchan en `127.0.0.1` por defecto.
- La identidad y la huella viajan fuera de banda; el descriptor HTTPS se
  verifica antes de leer el cuerpo.
- Un nodo simulado no puede declarar quorum; la interfaz lo etiqueta.
- Nada de `--insecure` ni de aceptar cualquier certificado para «que
  funcione la demo».

## 8. Herramientas y reutilización

| Herramienta | Papel | Licencia |
| --- | --- | --- |
| `tailnet-proxmox` | sirve PVE real en 8006 | contenedor publicado |
| `pvecm` / Corosync | membresía y quorum | PVE |
| Docker Compose | runtime actual del laboratorio | Apache-2.0 |
| k3s (fase 3) | supervisor alternativo | Apache-2.0 |
| Kubewasm | topología, inspector, terminal | MIT |
| Tabernetes | espera acotada, referencia de agente y HTTPS | MIT |
| unkernel | VMs Linux wasm de Kubewasm | ver upstream |

## 9. No objetivos

- Ejecutar PVE o KVM dentro de WebAssembly.
- Usar KWOK como prueba de quorum o de membresía.
- Gestionar invitados, HA, migraciones o adopción de nodos existentes en
  esta capa.
- Convertir la pestaña en un segundo plano de control del clúster.

## 10. Decisión solicitada

La secuencia recomendada es **Fase 1 → Fase 2 → Fase 3**. La fase 1 da una
presentación útil sin añadir dependencias; la fase 2 aporta la estética de
Kubewasm sobre datos reales; la fase 3 decide si Kubernetes sustituye a
Compose como supervisor.

Si prefieres empezar por Kubernetes, la fase 3 se puede adelantar, pero
entonces la primera aceptación incluye validar Corosync sobre k3s antes de
invertir en la interfaz.
