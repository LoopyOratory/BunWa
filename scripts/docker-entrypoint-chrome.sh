#!/bin/sh
# Ensure a headful Chrome has an X server even when an orchestrator preserves
# an old container Command that starts Bun directly instead of xvfb-run.
set -eu

# If the command already runs under xvfb-run, do not start a second server.
case "${1:-}" in
  xvfb-run|*/xvfb-run) exec "$@" ;;
esac

if [ -z "${DISPLAY:-}" ]; then
  export DISPLAY=:99
fi

display_num=${DISPLAY#*:}
display_num=${display_num%%.*}
socket="/tmp/.X11-unix/X${display_num}"

if [ ! -S "$socket" ]; then
  Xvfb "$DISPLAY" -screen 0 1440x900x24 -nolisten tcp >/tmp/bunwa-xvfb.log 2>&1 &
  i=0
  while [ ! -S "$socket" ] && [ "$i" -lt 50 ]; do
    sleep 0.1
    i=$((i + 1))
  done
fi

# Preserve the base image's command normalization (for example, `bun ...`).
exec /usr/local/bin/docker-entrypoint.sh "$@"
