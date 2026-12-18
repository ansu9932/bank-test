#!/bin/bash
# Run as the host administrator from a private directory containing the relay.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
socket_dir="${1:?Pass the absolute path to the backend .channel directory}"
bank_dir="${2:?Pass the absolute path to the host logs/.channel-banking directory}"
[[ "$bank_dir" =~ ^/[a-zA-Z0-9_./-]+/logs/\.channel-banking$ && -d "$(dirname "$bank_dir")" ]] || exit 1
[[ "$socket_dir" =~ ^/[a-zA-Z0-9_./-]+/\.channel$ && -d "$(dirname "$socket_dir")" ]] || exit 1
install -d -m 0700 -o 1000 -g 1000 "$socket_dir" "$bank_dir" .state/relay .state/device
install -d -m 0700 .secrets
if [[ ! -f .secrets/relay && ! -f .secrets/engine ]]; then
  token="$(openssl rand -hex 32)"
  printf 'CHANNEL_TOKEN=%s\nCHANNEL_HMAC=%s\n' "$token" "$(openssl rand -hex 32)" > .secrets/relay
  printf 'WAHA_API_KEY=sha512:%s\n' "$(printf %s "$token" | sha512sum | cut -d' ' -f1)" > .secrets/engine
fi
test -s .secrets/relay && test -s .secrets/engine || exit 1
printf 'CHANNEL_CONTROL_DIR=%s\nCHANNEL_BANK_DIR=%s\n' "$socket_dir" "$bank_dir" > .env
docker compose config --quiet
docker compose up -d
