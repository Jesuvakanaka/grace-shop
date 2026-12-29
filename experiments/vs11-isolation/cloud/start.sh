#!/bin/sh
# The database is inside the container, with the data the image was built with. Nothing outlives the container.
set -eu
pg_ctl -D /demo/pg -w -o "-c listen_addresses=localhost -c unix_socket_directories=/tmp -c shared_buffers=64MB -c max_connections=40" -l /tmp/postgres.log start
exec node --import tsx experiments/vs11-isolation/cloud/serve.ts
