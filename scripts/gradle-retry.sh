#!/bin/bash
# Runs ./gradlew of the current folder with the given arguments, up to three times when a download
# failed (Maven Central's 429, a 5xx, a dropped connection): what did arrive is kept, so each try needs
# less. Any other failure ends it at once. Used by the workflows.
set -uo pipefail

log=$(mktemp)
trap 'rm -f "$log"' EXIT

for wait in ${GRADLE_RETRY_WAITS:-60 180} last; do
  ./gradlew --no-daemon "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  [ "$status" = 0 ] && exit 0
  if [ "$wait" = last ] ||
    ! grep -qE 'status code (429|5[0-9]{2})|Could not (GET|HEAD) |[Tt]imed out|Connection reset' "$log"; then
    exit "$status"
  fi
  echo "::warning::A Gradle download failed, trying again in $wait s"
  sleep "$wait"
done
