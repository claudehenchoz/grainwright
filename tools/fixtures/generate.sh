#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
#
# Regenerates the didder reference images. Needs git, Go, and Python 3.
# Normal test runs do not need this script.
set -euo pipefail

commit=408a18aef878b456fe5cdbec406070fd5bd5c2d2
fixtures=$(cd "$(dirname "$0")/../../crates/grainwright-core/tests/fixtures/didder" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git clone -q https://github.com/makew0rld/didder "$work/didder"
git -C "$work/didder" checkout -q "$commit"
(cd "$work/didder" && go build -o "$work/didder-bin" .)

mkdir -p "$fixtures/input" "$fixtures/output"
python3 "$here/make_inputs.py" "$fixtures/input"

count=0
while IFS=$'\t' read -r name input palette recolor strength method; do
    [[ $name == \#* ]] && continue
    options=(--palette "${palette//,/ }" "--strength=$strength")
    [[ $recolor == - ]] || options+=(--recolor "${recolor//,/ }")
    read -ra command <<<"$method"
    "$work/didder-bin" "${options[@]}" -i "$fixtures/input/$input.png" \
        -o "$fixtures/output/$name.png" "${command[@]}"
    count=$((count + 1))
done <"$fixtures/cases.tsv"

while IFS=$'\t' read -r file inputs palette extra method animation _; do
    [[ $file == \#* ]] && continue
    options=(--palette "${palette//,/ }")
    if [[ $extra != - ]]; then
        read -ra words <<<"$extra"
        # A list of colors needs spaces inside one argument.
        options+=("${words[@]//,/ }")
    fi
    if [[ $animation != - ]]; then
        read -r fps plays <<<"$animation"
        options+=("--fps=$fps" "--loop=$plays")
    fi
    for input in ${inputs//,/ }; do
        options+=(-i "$fixtures/input/$input.png")
    done
    read -ra command <<<"$method"
    "$work/didder-bin" "${options[@]}" -o "$fixtures/output/$file" "${command[@]}"
    count=$((count + 1))
done <"$fixtures/pipeline.tsv"

{
    echo "didder $commit"
    (cd "$work/didder" && go list -m \
        github.com/makeworld-the-better-one/dither/v2 github.com/disintegration/imaging \
        github.com/joshdk/quantize)
    go version
} >"$fixtures/VERSIONS"
echo "Wrote $count images."
