#!/usr/bin/env bash
set -euo pipefail

mode=install
if (( $# > 0 )); then
  if (( $# != 1 )) || [[ "$1" != '--update' ]]; then
    echo "Usage: bash setup-pi.sh [--update]" >&2
    exit 1
  fi
  mode=update
fi

if (( EUID == 0 )); then
  echo "Run this script as your normal Pi user, not root." >&2
  exit 1
fi

app_dir="$(pwd -P)"
user_name="$(id -un)"
user_id="$(id -u)"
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

version=v22.23.5
node_dir="$HOME/.local/opt/node-${version}-linux-${arch}"
unit_path=/etc/systemd/system/pfgrid.service
autostart_path="$HOME/.config/autostart/pfgrid-display.desktop"
if [[ -e "$autostart_path" || -L "$autostart_path" ]]; then
  if [[ -L "$autostart_path" || ! -f "$autostart_path" ]] \
    || ! grep -Fxq '# Managed by pfGRID setup-pi.sh' "$autostart_path" \
    || ! grep -Fxq "Exec=$node_dir/bin/node $app_dir/pi-display-agent.js" "$autostart_path"; then
    echo "An existing pfGRID display autostart entry belongs to another installation; inspect it first." >&2
    exit 1
  fi
fi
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

if [[ "$mode" == update ]]; then
  if [[ "$existing_service" != true ]]; then
    echo "No pfGRID installation found here. Run bash setup-pi.sh first." >&2
    exit 1
  fi
  for command in curl tar xz sha256sum openssl chromium; do
    if ! command -v "$command" >/dev/null 2>&1; then
      echo "Missing $command. Run bash setup-pi.sh to restore the prerequisites." >&2
      exit 1
    fi
  done
else
  sudo apt-get update
  sudo apt-get install -y ca-certificates curl xz-utils openssl chromium
fi

archive="node-${version}-linux-${arch}.tar.xz"
base_url="https://nodejs.org/dist/${version}"

cleanup() {
  if [[ -n "${tmp:-}" && -d "$tmp" ]]; then
    rm -f -- "$tmp/$archive" "$tmp/SHASUMS256.txt"
    if ! rmdir -- "$tmp"; then
      echo "Temporary files remain in $tmp; inspect and remove them." >&2
    fi
  fi
  if [[ -n "${unit:-}" && -f "$unit" ]]; then rm -f -- "$unit"; fi
  if [[ -n "${key_tmp:-}" && -f "$key_tmp" ]]; then rm -f -- "$key_tmp"; fi
  if [[ -n "${cert_tmp:-}" && -f "$cert_tmp" ]]; then rm -f -- "$cert_tmp"; fi
  if [[ -n "${public_key_tmp:-}" && -f "$public_key_tmp" ]]; then rm -f -- "$public_key_tmp"; fi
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

key_path="$app_dir/data/https-key.pem"
cert_path="$app_dir/data/https-cert.pem"
if [[ -e "$key_path" || -L "$key_path" || -e "$cert_path" || -L "$cert_path" ]]; then
  if [[ -L "$key_path" || -L "$cert_path" || ! -f "$key_path" || ! -f "$cert_path" ]]; then
    echo "HTTPS key and certificate must both be regular files; inspect $app_dir/data." >&2
    exit 1
  fi
  if ! openssl x509 -in "$cert_path" -noout -checkend 0; then
    echo "The HTTPS certificate is invalid or expired; replace the certificate and key." >&2
    exit 1
  fi
else
  mkdir -p "$app_dir/data"
  key_tmp="$(mktemp "$app_dir/data/.https-key.XXXXXX")"
  cert_tmp="$(mktemp "$app_dir/data/.https-cert.XXXXXX")"
  san="$(node -e '
    const os = require("node:os")
    const net = require("node:net")
    const entries = new Set(["DNS:localhost", "IP:127.0.0.1", "IP:::1"])
    const name = os.hostname()
    if (name.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(name)) {
      entries.add(`DNS:${name}`)
      entries.add(`DNS:${name}.local`)
    }
    for (const addresses of Object.values(os.networkInterfaces())) {
      for (const entry of addresses || []) {
        if (net.isIP(entry.address)) entries.add(`IP:${entry.address}`)
      }
    }
    console.log([...entries].join(","))
  ')"
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
    -subj '/CN=pfGRID local' -addext "subjectAltName=$san" \
    -addext 'basicConstraints=critical,CA:FALSE' \
    -keyout "$key_tmp" -out "$cert_tmp"
  chmod 600 "$key_tmp"
  mv "$key_tmp" "$key_path"
  mv "$cert_tmp" "$cert_path"
fi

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
Environment=PORT=443
Environment=NODE_ENV=production
Environment=TLS_KEY_PATH=$key_path
Environment=TLS_CERT_PATH=$cert_path
Environment=PFGRID_KIOSK_SOCKET=/run/user/$user_id/pfgrid-display.sock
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
mkdir -p "$HOME/.config/autostart"
cat > "$autostart_path" <<EOF
# Managed by pfGRID setup-pi.sh
[Desktop Entry]
Type=Application
Name=pfGRID display launcher
Exec=$node_dir/bin/node $app_dir/pi-display-agent.js
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now pfgrid.service

public_key_tmp="$(mktemp)"
openssl x509 -in "$cert_path" -pubkey -noout > "$public_key_tmp"
sleep 1
# Pin the self-signed certificate's public key rather than trusting a CA.
for _ in {1..20}; do
  if systemctl is-active --quiet pfgrid.service \
    && curl -fsS --insecure --pinnedpubkey "$public_key_tmp" https://127.0.0.1/api/display-session >/dev/null; then
    echo "pfGRID is running on HTTPS port 443. Use https://<pi-ip>/dm for the DM view or https://<pi-ip>/display for the display."
    echo "The certificate is self-signed; browsers will show a security warning."
    echo "Log in or log out and back in to the Pi desktop to start the display launcher."
    openssl x509 -in "$cert_path" -noout -fingerprint -sha256
    exit 0
  fi
  sleep 1
done

echo "pfGRID did not become ready. Check: journalctl -u pfgrid -n 50" >&2
exit 1
