#!/bin/sh
# Pi Roam listens only inside of the container. Compose offers this second port on the
# computer that runs it, and nowhere else.
socat TCP-LISTEN:8800,fork,reuseaddr TCP:127.0.0.1:8799 &
# A BAAG on the same computer answers only under its own address, http://localhost and its
# port. So this container has the same address and passes everything on.
if [ -n "${BAAG_PORT:-}" ]; then
  socat "TCP-LISTEN:$BAAG_PORT,bind=127.0.0.1,fork,reuseaddr" TCP:studio:7410 &
fi
exec pi-roam server
