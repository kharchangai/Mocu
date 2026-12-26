#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/apt-linux.sh"
stage=$(mktemp -d)
trap 'rm -f -- "$stage/stdout" "$stage/stderr"; rmdir "$stage"' EXIT

# Simulate the Linux package manager and elapsed lock wait without running APT.
calls=0
waits=0
scenario=list-lock
apt-get() {
  calls=$((calls + 1))
  [[ "$LC_ALL" = C && "$DEBIAN_FRONTEND" = noninteractive ]]
  [[ "$1" = -o && "$2" = DPkg::Lock::Timeout=0 ]]
  case "$scenario" in
    list-lock)
      if [ "$calls" -le 2 ]; then
        echo 'E: Could not get lock /var/lib/apt/lists/lock. It is held by process 123 (apt-get)' >&2
        return 100
      fi
      [[ "$3" = update ]] ;;
    dpkg-lock)
      if [ "$calls" = 1 ]; then
        echo 'E: Could not get lock /var/lib/dpkg/lock-frontend - open (11: Resource temporarily unavailable)' >&2
        return 100
      fi
      [[ "$3" = install && "$4" = -y && "$5" = google-chrome-stable ]] ;;
    non-lock)
      echo 'E: Unable to locate package fixture' >&2
      return 100 ;;
    timeout)
      echo 'E: Could not get lock /var/lib/apt/lists/lock. It is held by process 123 (apt-get)' >&2
      return 100 ;;
  esac
}
sleep() {
  waits=$((waits + 1))
  SECONDS=$((SECONDS + $1))
}

mocu_apt update >"$stage/stdout" 2>"$stage/stderr"
[[ "$calls" = 3 && "$waits" = 2 ]]
grep -q 'Waiting to retry APT' "$stage/stdout"
[[ ! -s "$stage/stderr" ]]

scenario=dpkg-lock calls=0 waits=0
mocu_apt install -y google-chrome-stable >"$stage/stdout" 2>"$stage/stderr"
[[ "$calls" = 2 && "$waits" = 1 ]]

scenario=non-lock calls=0 waits=0
if mocu_apt install -y fixture >"$stage/stdout" 2>"$stage/stderr"; then exit 1; else [[ "$?" = 100 ]]; fi
[[ "$calls" = 1 && "$waits" = 0 ]]
grep -q 'Unable to locate package' "$stage/stderr"

scenario=timeout calls=0 waits=0
SECONDS=0
if mocu_apt update >"$stage/stdout" 2>"$stage/stderr"; then exit 1; else [[ "$?" = 100 ]]; fi
[[ "$calls" -gt 1 && "$waits" -le 60 ]]
grep -q 'still busy after 5 minutes' "$stage/stderr"
echo 'APT lock retry tests passed.'
