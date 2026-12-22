#!/bin/bash
# Compile the bench programs beside this script and record the checksums of sources and images.
# Run it after changing any of them; tests/p1BenchPrograms.test.ts fails until it has been.
set -euo pipefail
cd "$(dirname "$0")"

for program in count big32k burst prompt; do
  pnuts -q "$program.spin"
done
pnut-ts -q -d p2burst.spin2

sha256sum serial_out.spin count.spin big32k.spin burst.spin prompt.spin p2burst.spin2 \
  count.binary big32k.binary burst.binary prompt.binary p2burst.bin > SHA256SUMS
