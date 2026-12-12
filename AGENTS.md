<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# AGENTS.md

Quetzal tiene un solo objetivo de MVP: dos nodos de `tailnet-proxmox` con
membresía y quorum verificados mediante las herramientas nativas de PVE.
La [rama de archivo](https://github.com/mayas-alas/quetzal/tree/legacy-gnx-preview)
conserva el producto anterior.

El host de referencia es Linux x86-64 con Docker/Compose y `/dev/fuse`;
Windows/macOS usan una VM Linux. Solo `pve-a` publica 8006; `pve-b` queda
en la red interna. `https://kernel.gnx` dirige al panel de PVE en 8006;
`https://ui.kernel.gnx` es la interfaz propia de GNX.

- Trabajar sobre el laboratorio de Compose dedicado. No adoptar nodos
  externos, forzar votos, ni eliminar volúmenes como parte de una prueba
  fuera del CI del laboratorio.
- La revisión de imagen está fijada por digest. No anunciar una
  clusterización comprobada hasta verificar quorum desde ambos nodos.
- La identidad en `.gnx/lab.json` es única y estable: no rotarla ni
  reescribir el nombre del clúster para "arreglar" un laboratorio. Una
  invitación pertenece a esa identidad y lleva la huella que debe coincidir.
- No relajar la verificación de la huella TLS en `src/trust.mjs` ni unir
  nodos con `pvecm` sin comprobar antes el certificado desde el nodo que se
  une. Una pestaña es consola y no vota: el contenedor que muestra es el
  miembro de Corosync. El objetivo son dos nodos; no añadir un tercero para
  la demo.
- Reutilizar código de Tabernetes solo si resuelve un paso del MVP.
  Conservar el aviso y la licencia de las partes adaptadas. `upstream/` no
  se edita: se reemplaza por una revisión nueva y se anota en
  `third_party/tabernetes/PROVENANCE.md`.
- Nuevos archivos: cabecera SPDX y copyright; GPL-2.0-or-later para GNX,
  MIT para el código adaptado de Tabernetes. Usar commits imperativos.
