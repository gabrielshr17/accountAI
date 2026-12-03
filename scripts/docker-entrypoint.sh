#!/bin/sh
set -e

data_dir="${ACCOUNTAI_DATA_DIR:-/app/data}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$data_dir"
  if ! su-exec accountai sh -c "test -w \"$data_dir\""; then
    chown -R accountai:accountai "$data_dir"
  fi
  exec su-exec accountai "$@"
fi

exec "$@"
