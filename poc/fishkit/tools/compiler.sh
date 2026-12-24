#!/bin/bash
# Project-local Apple compiler driver. Emit a map for the app link only.
set -euo pipefail
args=("$@")
for ((i = 0; i < $#; i++)); do
    # Blood links into a .b2-link temp dir under MacOS/ before renaming the
    # result to the final -o path, so match the temp path too.
    if [[ ${args[i]} == -o && ${args[i+1]:-} == *MacOS*Surffish ]]; then
        args+=(-Xlinker -map -Xlinker "$FISHKIT_LINK_MAP")
        break
    fi
done
printf '%q ' "${args[@]}" >> "$FISHKIT_CC_LOG"
printf '\n' >> "$FISHKIT_CC_LOG"
exec /usr/bin/clang "${args[@]}"
