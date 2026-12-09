#!/bin/bash
# Compile the Qt apps for the installed system (Debian trixie, Qt 6.8) in a
# Debian trixie container, so the installed system needs no compiler and no
# -dev packages. Called by build-iso.sh; can also be run on its own.
#
# Output (in ./qt-apps/):
#   qt-apps.tar            files to extract over / on the installed system
#                          (owner root, modes kept), installed by scripts/main.sh:
#                            ticket-reservation -> /usr/local/bin  (kiosk)
#                            bq-screen-manager  -> /usr/bin + /etc/bank-queue/screen-manager.conf
#                            bq-tv              -> /usr/bin + /etc/bank-queue/tv.conf
#                                                  + /usr/share/bank-queue/tv/voice
#   runtime-packages.txt   Debian packages of the shared libraries the binaries
#                          link to (added to custom-debs by build-iso.sh)
#
# Unit tests run in the container too; SKIP_TESTS=1 skips them.
# Needs podman (rootless is fine) and internet on the first run (image build).
set -euo pipefail
cd "$(dirname "$0")"

DEBIAN_IMAGE=${DEBIAN_IMAGE:-docker.io/library/debian:13.8}
IMAGE=localhost/bank-queue-qt-build:${DEBIAN_IMAGE##*:}
OUT=./qt-apps

podman build --build-arg DEBIAN_IMAGE="$DEBIAN_IMAGE" -t "$IMAGE" -f qt-build/Containerfile qt-build

rm -rf "$OUT"
mkdir -p "$OUT"

# The repo is mounted read-only; build dirs stay in the container.
# bq-tv embeds ../contracts/settings.json, so the source layout is kept.
podman run --rm \
    -v "$PWD:/src:ro,z" \
    -v "$PWD/$OUT:/out:z" \
    -e SKIP_TESTS="${SKIP_TESTS:-0}" \
    "$IMAGE" bash -euo pipefail -c '
        build_app() { # <source dir> <install prefix>
            local name=$(basename "$1")
            echo "=== $name"
            cmake -S "/src/$1" -B "/build/$name" -DCMAKE_BUILD_TYPE=Release
            cmake --build "/build/$name" -j"$(nproc)"
            if [ "$SKIP_TESTS" != 1 ] && [ -f "/build/$name/CTestTestfile.cmake" ]; then
                (cd "/build/$name" && QT_QPA_PLATFORM=offscreen ctest --output-on-failure)
            fi
            DESTDIR=/stage cmake --install "/build/$name" --prefix "$2" --strip
        }
        build_app apps/ticket-reservation /usr/local
        build_app screen-manager /usr
        build_app tv-display /usr

        # Packages that hold the shared libraries of the binaries (Qt plugins and
        # QML modules are loaded at run time: build-iso.sh lists those).
        for bin in /stage/usr/local/bin/* /stage/usr/bin/*; do
            ldd "$bin" | awk "/=> \\//{print \$3}"
        done | sort -u | while read -r lib; do
            dpkg -S "$(readlink -f "$lib")" 2>/dev/null || dpkg -S "$lib"
        done | cut -d: -f1 | sort -u > /out/runtime-packages.txt

        tar -C /stage --owner=0 --group=0 --numeric-owner -cf /out/qt-apps.tar .
    '

echo "Qt apps: $OUT/qt-apps.tar"
tar -tf "$OUT/qt-apps.tar" | grep -v '/$' | sed 's/^\./  /'
echo "Runtime packages: $(tr '\n' ' ' < "$OUT/runtime-packages.txt")"
