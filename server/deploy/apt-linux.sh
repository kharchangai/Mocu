#!/usr/bin/env bash
# APT's package-index lock is independent of its dpkg locks. Retry the actual
# operation so a competing package manager can finish without a lock-file race.
mocu_apt() {
  local log deadline status waiting=0
  log=$(mktemp "$stage/apt.XXXXXX") || return 1
  deadline=$((SECONDS + 300))
  while true; do
    if LC_ALL=C DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=0 "$@" >"$log" 2>&1; then
      cat "$log"
      rm -f -- "$log"
      return 0
    else
      status=$?
    fi
    if ! grep -Eq 'Could not get lock .*([Ii]t is held by process|Resource temporarily unavailable)|Unable to acquire the dpkg frontend lock.*is another process using it' "$log"; then
      cat "$log" >&2
      rm -f -- "$log"
      return "$status"
    fi
    if (( SECONDS >= deadline )); then
      cat "$log" >&2
      rm -f -- "$log"
      echo 'Linux package manager is still busy after 5 minutes. Wait for the other package operation to finish, then retry Mocu.' >&2
      return "$status"
    fi
    if [ "$waiting" = 0 ]; then
      echo 'Linux package manager is busy. Waiting to retry APT…'
      waiting=1
    fi
    sleep 5
  done
}
