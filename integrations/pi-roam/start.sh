#!/bin/sh
# Pi Roam listens only inside of the container. Compose offers this second port on the
# computer that runs it, and nowhere else. The first has the number that you open there, so
# that the links are right.
port=${PI_ROAM_PORT:-8799}
socat TCP-LISTEN:18800,fork,reuseaddr "TCP:127.0.0.1:$port" &
# A BAAG on the same computer answers only under its own address, http://localhost and its
# port. So this container has the same address and passes everything on.
if [ -n "${BAAG_PORT:-}" ]; then
  socat "TCP-LISTEN:$BAAG_PORT,bind=127.0.0.1,fork,reuseaddr" TCP:studio:7410 &
fi
exec pi-roam server --port "$port"
