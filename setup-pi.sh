#!/usr/bin/env bash
set -euo pipefail

if (( EUID == 0 )); then
  echo "Run this script as your normal Pi user, not root." >&2
  exit 1
fi

app_dir="$(pwd -P)"
user_name="$(id -un)"
if [[ ! -f package-lock.json || ! -f server.js || ! -f package.json ]]; then
  echo "Run this script from the pfGRID repository directory." >&2
  exit 1
fi

if [[ ! "$app_dir" =~ ^/[a-zA-Z0-9_./-]+$ || ! "$HOME" =~ ^/[a-zA-Z0-9_./-]+$ || ! "$user_name" =~ ^[a-z_][a-z0-9_-]*$ ]]; then
  echo "The repository path, home path, or username contains unsupported characters." >&2
  exit 1
fi

case "$(dpkg --print-architecture)" in
  arm64) arch=arm64 ;;
  armhf) arch=armv7l ;;
  *) echo "Unsupported architecture: this installer requires arm64 or armhf." >&2; exit 1 ;;
esac

unit_path=/etc/systemd/system/pfgrid.service
existing_service=false
if [[ -e "$unit_path" || -L "$unit_path" ]] || systemctl cat pfgrid.service >/dev/null 2>&1; then
  if [[ -L "$unit_path" || ! -f "$unit_path" ]] \
    || ! grep -Fxq '# Managed by pfGRID setup-pi.sh' "$unit_path" \
    || ! grep -Fxq "WorkingDirectory=$app_dir" "$unit_path" \
    || ! grep -Fxq "User=$user_name" "$unit_path"; then
    echo "An existing pfgrid.service belongs to another installation; inspect it first." >&2
    exit 1
  fi
  existing_service=true
fi

sudo apt-get update
sudo apt-get install -y ca-certificates curl xz-utils

version=v22.23.5
archive="node-${version}-linux-${arch}.tar.xz"
node_dir="$HOME/.local/opt/node-${version}-linux-${arch}"
base_url="https://nodejs.org/dist/${version}"

cleanup() {
  if [[ -n "${tmp:-}" && -d "$tmp" ]]; then
    rm -f -- "$tmp/$archive" "$tmp/SHASUMS256.txt"
    if ! rmdir -- "$tmp"; then
      echo "Temporary files remain in $tmp; inspect and remove them." >&2
    fi
  fi
  if [[ -n "${unit:-}" && -f "$unit" ]]; then rm -f -- "$unit"; fi
}
trap cleanup EXIT

if [[ ! -x "$node_dir/bin/node" ]]; then
  if [[ -e "$node_dir" ]]; then
    echo "Incomplete Node installation at $node_dir; inspect it first." >&2
    exit 1
  fi
  mkdir -p "$HOME/.local/opt"
  tmp="$(mktemp -d "$HOME/.local/opt/.pfgrid-setup.XXXXXX")"
  echo "Downloading Node.js to $tmp"
  curl -fsS "$base_url/$archive" -o "$tmp/$archive"
  curl -fsS "$base_url/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp"; grep -F "  $archive" SHASUMS256.txt | sha256sum -c -)
  tar -xJf "$tmp/$archive" -C "$tmp"
  mv "$tmp/node-${version}-linux-${arch}" "$node_dir"
fi

if [[ "$("$node_dir/bin/node" --version)" != "$version" || ! -x "$node_dir/bin/npm" ]]; then
  echo "The Node installation at $node_dir is invalid." >&2
  exit 1
fi
export PATH="$node_dir/bin:$PATH"

if [[ "$existing_service" == true ]]; then
  echo "Stopping pfGRID while rebuilding."
  sudo systemctl stop pfgrid.service
fi
npm ci --include=dev
npm run build

unit="$(mktemp)"
cat > "$unit" <<EOF
# Managed by pfGRID setup-pi.sh
[Unit]
Description=pfGRID
After=network.target

[Service]
Type=simple
User=$user_name
WorkingDirectory=$app_dir
Environment=HOST=0.0.0.0
Environment=PORT=80
Environment=NODE_ENV=production
ExecStart=$node_dir/bin/node $app_dir/server.js --production
Restart=on-failure
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

sudo install -m 644 "$unit" "$unit_path"
rm -f "$unit"
sudo systemctl daemon-reload
sudo systemctl enable --now pfgrid.service

sleep 1
for _ in {1..20}; do
  if systemctl is-active --quiet pfgrid.service \
    && curl -fsS http://127.0.0.1/api/display-session >/dev/null; then
    echo "pfGRID is running on HTTP port 80. Use http://<pi-ip>/ from your network."
    exit 0
  fi
  sleep 1
done

echo "pfGRID did not become ready. Check: journalctl -u pfgrid -n 50" >&2
exit 1
