#!/usr/bin/env bash
# Stage libcma-binding-node into vendor/ for Docker / cartesi build context.
#
# Source resolution (first match wins):
#   1. LIBCMA_BINDING_NODE — absolute path to a local checkout
#   2. ../../../../libcma-binding-node — cartesi-skills layout (sibling of comet/)
#   3. ../../../libcma-binding-node — sibling of the comet monorepo root
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${ROOT}/vendor/libcma-binding-node"

if [[ -n "${LIBCMA_BINDING_NODE:-}" ]]; then
  PKG="$(cd "${LIBCMA_BINDING_NODE}" && pwd)"
elif [[ -d "${ROOT}/../../../../libcma-binding-node" ]]; then
  PKG="$(cd "${ROOT}/../../../../libcma-binding-node" && pwd)"
elif [[ -d "${ROOT}/../../../libcma-binding-node" ]]; then
  PKG="$(cd "${ROOT}/../../../libcma-binding-node" && pwd)"
else
  echo "error: libcma-binding-node not found." >&2
  echo "Set LIBCMA_BINDING_NODE to a local checkout, e.g.:" >&2
  echo "  export LIBCMA_BINDING_NODE=/path/to/libcma-binding-node" >&2
  echo "  ./scripts/vendor-libcma.sh" >&2
  exit 1
fi

if [[ ! -d "${PKG}" ]]; then
  echo "error: libcma-binding-node not found at ${PKG}" >&2
  exit 1
fi

rm -rf "${DEST}"
mkdir -p "${ROOT}/vendor"
if command -v rsync >/dev/null 2>&1; then
  rsync -a \
    --exclude node_modules \
    --exclude build \
    --exclude lib \
    --exclude examples \
    --exclude templates \
    --exclude deps.bak.local \
    --exclude 'deps/machine-asset-tools/build' \
    --exclude 'deps/machine-asset-tools/third-party' \
    "${PKG}/" "${DEST}/"
else
  mkdir -p "${DEST}"
  tar -C "${PKG}" \
    --exclude=node_modules --exclude=build --exclude=lib --exclude=examples \
    --exclude=templates --exclude=deps.bak.local \
    --exclude=deps/machine-asset-tools/build \
    --exclude=deps/machine-asset-tools/third-party \
    -cf - . | tar -C "${DEST}" -xf -
fi

echo "[vendor] ${DEST} (from ${PKG})"
ls "${DEST}" | head
