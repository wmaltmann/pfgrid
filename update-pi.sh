#!/usr/bin/env bash
set -euo pipefail

if (( $# != 0 )); then
  echo "Usage: bash update-pi.sh" >&2
  exit 1
fi
if [[ ! -f setup-pi.sh ]]; then
  echo "Run this script from the pfGRID repository directory." >&2
  exit 1
fi

exec bash ./setup-pi.sh --update
