<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 GNX contributors -->

# Procedencia de Tabernetes

`upstream/` es una copia sin modificaciones de
[fzakaria/tabernetes](https://github.com/fzakaria/tabernetes) en la revisión
`778a61139e0da9aea42e2c20199d6dd487391bd9` (MIT, ver
[`upstream/LICENSE`](upstream/LICENSE)). Se importó con `git read-tree --prefix`
para que el árbol coincida byte a byte con el original
(`tree 746c13ddc7945829d8b70225f8c9e88515c4b01e`).

GNX no lo compila ni lo despliega todavía. Sirve como referencia para:

- `internal/agent/view.go`: la vista de nodos y pods que el agente publica.
- `internal/agent/pods.go`: la espera acotada antes de declarar un pod en
  ejecución, adaptada en [`wait.mjs`](wait.mjs).
- `cmd/tabernetes/main.go`: el servidor HTTPS del kubelet de cada pestaña,
  con certificado y CA de cliente; y el sitio que sirve la página de unión.
- `web/join.js`: qué declara una pestaña al unirse y cómo recibe su nombre.

Los nodos de pestaña no aportan votos a Corosync: el quorum del laboratorio
PVE se comprueba con la CLI nativa, desde los nodos que sí son PVE.
