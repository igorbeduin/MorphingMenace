#!/usr/bin/env bash
# Compila core/ para WASM. Uso: tools/wasm.sh saida.wasm [flags extras]
set -euo pipefail
cd "$(dirname "$0")/.."
out=$1; shift
export ZIG_GLOBAL_CACHE_DIR="$PWD/build/zig-cache" ZIG_LOCAL_CACHE_DIR="$PWD/build/zig-cache"
.venv/bin/python -m ziglang c++ -target wasm32-freestanding -std=c++20 -O3 -flto -ffast-math \
  -fno-exceptions -fno-rtti -fno-threadsafe-statics -nostdlib -Wall -Wextra \
  -mbulk-memory -mnontrapping-fptoint -fno-builtin-memset -fno-builtin-memcpy \
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=16384 -Wl,--initial-memory=131072 "$@" core/core.cpp -o "$out"
