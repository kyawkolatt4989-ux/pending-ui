#!/usr/bin/env bash
set -Eeuo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"
source "$INSTALLER_ROOT/config/signing.conf"

verify_release() (
  local archive="${1:-}"
  local checksum="${2:-}"
  local signature="${3:-}"
  local gnupghome='' status fingerprint
  local archive_name expected_hash checksum_name actual_hash
  local -a checksum_lines=()

  cleanup_verify() {
    if [[ -n "$gnupghome" && -d "$gnupghome" ]]; then
      rm -rf -- "$gnupghome"
    fi
  }
  trap cleanup_verify EXIT

  [[ -n "$RELEASE_SIGNING_FINGERPRINT" ]] ||
    die "Trusted signing fingerprint is not configured."
  [[ "$RELEASE_SIGNING_FINGERPRINT" =~ ^[A-Fa-f0-9]{40}$ ]] ||
    die "Invalid signing fingerprint."
  [[ -f "$RELEASE_PUBLIC_KEY" && ! -L "$RELEASE_PUBLIC_KEY" ]] ||
    die "Trusted public key is missing."
  [[ -f "$archive" && ! -L "$archive" ]] ||
    die "Release archive missing or unsafe."
  [[ -f "$checksum" && ! -L "$checksum" ]] ||
    die "Checksum file missing or unsafe."
  [[ -f "$signature" && ! -L "$signature" ]] ||
    die "Release signature missing or unsafe."

  log "Checking SHA256..."
  archive_name="$(basename -- "$archive")"
  [[ -n "$archive_name" && "$archive_name" != "." && "$archive_name" != ".." ]] ||
    die "Invalid release archive name."

  mapfile -t checksum_lines < "$checksum" ||
    die "Unable to read checksum file."
  [[ "${#checksum_lines[@]}" -eq 1 ]] ||
    die "Checksum file must contain exactly one line."

  if [[ "${checksum_lines[0]}" =~ ^([A-Fa-f0-9]{64})\ \ (.+)$ ]]; then
    expected_hash="${BASH_REMATCH[1],,}"
    checksum_name="${BASH_REMATCH[2]}"
  elif [[ "${checksum_lines[0]}" =~ ^([A-Fa-f0-9]{64})\ \*(.+)$ ]]; then
    expected_hash="${BASH_REMATCH[1],,}"
    checksum_name="${BASH_REMATCH[2]}"
  else
    die "Invalid SHA256 checksum format."
  fi

  [[ "$checksum_name" == "$archive_name" ]] ||
    die "Checksum filename does not match release archive."

  actual_hash="$(sha256sum -- "$archive" | awk '{print tolower($1)}')" ||
    die "Unable to calculate release SHA256."
  [[ "$actual_hash" == "$expected_hash" ]] ||
    die "Checksum verification failed."
  log "SHA256: MATCH"

  gnupghome="$(mktemp -d)" || die "Unable to create GPG temporary directory."
  chmod 700 "$gnupghome"

  gpg --homedir "$gnupghome" --batch --import "$RELEASE_PUBLIC_KEY" >/dev/null 2>&1 ||
    die "Unable to import trusted public key."

  status="$(
    gpg --homedir "$gnupghome" --batch --status-fd 1 \
      --verify "$signature" "$archive" 2>/dev/null
  )" || die "GPG signature verification failed."

  fingerprint="$(awk '$2=="VALIDSIG" {print $3; exit}' <<< "$status")"
  [[ -n "$fingerprint" && "${fingerprint^^}" == "${RELEASE_SIGNING_FINGERPRINT^^}" ]] ||
    die "Release signing key fingerprint mismatch."

  log "GPG signature: VALID"
  log "Trusted fingerprint: MATCH"
  log "Checking archive paths..."

  python3 - "$archive" <<'PY'
import gzip
import os
import sys
import tarfile
import zlib

path = sys.argv[1]

# Require one complete gzip stream and reject trailing or concatenated data.
try:
    dec = zlib.decompressobj(16 + zlib.MAX_WBITS)
    with open(path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            dec.decompress(chunk)
    if not dec.eof or dec.unused_data:
        raise ValueError("Incomplete gzip stream or trailing data")
except Exception as exc:
    print(f"Invalid gzip stream: {exc}", file=sys.stderr)
    sys.exit(1)

seen = set()
regular_files = 0

try:
    with tarfile.open(path, mode="r:gz") as tf:
        for member in tf:
            name = member.name

            if not name or "\x00" in name or "\\" in name:
                raise ValueError("Invalid archive path")

            if name.startswith("/"):
                raise ValueError("Absolute path detected")

            parts = name.split("/")
            while parts and parts[0] == ".":
                parts.pop(0)
            while parts and parts[-1] == "":
                parts.pop()

            if any(part in ("", ".", "..") for part in parts):
                raise ValueError("Unsafe archive path detected")

            normalized = "/".join(parts)
            if not normalized:
                if member.isdir() and name in (".", "./"):
                    continue
                raise ValueError("Empty archive path")

            if normalized in seen:
                raise ValueError("Duplicate archive path detected")
            seen.add(normalized)

            if not (member.isdir() or member.isfile()):
                raise ValueError("Links or special files are not allowed")

            if member.isfile():
                regular_files += 1

    if regular_files == 0:
        raise ValueError("Archive contains no regular files")

except Exception as exc:
    print(f"Invalid release archive: {exc}", file=sys.stderr)
    sys.exit(1)

print("Archive structure: VALID")
PY
  [[ "$?" -eq 0 ]] || die "Release archive validation failed."

  log "Release verification: PASSED"
)

