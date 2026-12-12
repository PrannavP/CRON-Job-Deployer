#!/usr/bin/env bash
set -euo pipefail

# send a reminder email via gmail smtps using curl
if [ $# -lt 1 ]; then
    echo "usage: $0 <path-to-eml-file>" >&2
    exit 1
fi

EML_FILE="$1"
if [ ! -f "$EML_FILE" ]; then
    echo "email payload file not found: $EML_FILE" >&2
    exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EML_DIR="$(cd "$(dirname "$EML_FILE")" && pwd)"
PROJECT_DIR="$(cd "$EML_DIR/../.." && pwd)"
FALLBACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

# load gmail credentials from .env.local or .env when run from cron
load_env_var() {
    local key="$1"
    local file="$2"
    if [ -f "$file" ]; then
        local line
        line=$(grep -E "^${key}=" "$file" | tail -n 1 || true)
        if [ -n "$line" ]; then
            local val="${line#*=}"
            val="${val%\"}"
            val="${val#\"}"
            val="${val%\'}"
            val="${val#\'}"
            val="${val//$'\r'/}"
            printf '%s' "$val"
        fi
    fi
}

resolve_env_var() {
    local key="$1"
    local val=""
    for env_file in "$PROJECT_DIR/.env.local" "$PROJECT_DIR/.env" "$SCRIPT_DIR/.env.local" "$FALLBACK_DIR/.env.local"; do
        val="$(load_env_var "$key" "$env_file")"
        if [ -n "$val" ]; then
            printf '%s' "$val"
            return 0
        fi
    done
}

if [ -z "${GMAIL_USER:-}" ]; then
    GMAIL_USER="$(resolve_env_var GMAIL_USER)"
fi

if [ -z "${GMAIL_APP_PASSWORD:-}" ]; then
    GMAIL_APP_PASSWORD="$(resolve_env_var GMAIL_APP_PASSWORD)"
fi

if [ -z "${GMAIL_USER:-}" ] || [ -z "${GMAIL_APP_PASSWORD:-}" ]; then
    echo "GMAIL_USER and GMAIL_APP_PASSWORD must be configured" >&2
    exit 1
fi

RECIPIENT=$(grep -i "^To:" "$EML_FILE" | head -n 1 | sed -E 's/^[Tt][Oo]:[[:space:]]*//' | tr -d '\r')
if [ -z "$RECIPIENT" ]; then
    echo "missing To header in $EML_FILE" >&2
    exit 1
fi

TMP_MAIL=$(mktemp)
trap 'rm -f "$TMP_MAIL"' EXIT

{
    printf 'From: %s\n' "$GMAIL_USER"
    cat "$EML_FILE"
} > "$TMP_MAIL"

curl --silent --show-error --fail --ssl-reqd \
    --url "smtps://smtp.gmail.com:465" \
    --user "${GMAIL_USER}:${GMAIL_APP_PASSWORD}" \
    --mail-from "${GMAIL_USER}" \
    --mail-rcpt "${RECIPIENT}" \
    --upload-file "${TMP_MAIL}"
