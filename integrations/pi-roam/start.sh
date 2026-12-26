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
# The model of the team lead. These files belong to whoever runs the container, so they are
# only written if they are missing or empty.
own="$HOME/.config/pi/server/default"
mkdir -p "$own"
for name in pi.json models.json; do
  [ -s "$own/$name" ] || { cp "/opt/lead/$name" "$own/$name.new" && mv "$own/$name.new" "$own/$name"; }
done
exec pi-roam server --port "$port"
