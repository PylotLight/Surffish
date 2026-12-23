#!/bin/bash
# Project-local Apple compiler driver. Emit a map for the app link only.
set -euo pipefail
args=("$@")
for ((i = 0; i < $#; i++)); do
    if [[ ${args[i]} == -o && ${args[i+1]:-} == *FishWindow* ]]; then
        args+=(-Xlinker -map -Xlinker "$FISHKIT_LINK_MAP")
        break
    fi
done
printf '%q ' "${args[@]}" >> "$FISHKIT_CC_LOG"
printf '\n' >> "$FISHKIT_CC_LOG"
exec /usr/bin/clang "${args[@]}"
