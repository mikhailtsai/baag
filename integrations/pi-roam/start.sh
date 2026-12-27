#!/bin/sh
# Puts everything in its place, starts the keeper and then Pi Roam as a user of its own.
set -e
# Docker can start this with any umask, and the same is true for `docker compose exec`.
umask 022
chown root:root /keeper /work /run/baag
chmod 711 /keeper /run/baag
chmod 755 /work
chown build:build /home/build && chmod 700 /home/build
chown node:node /home/node && chmod 700 /home/node
move.sh
# The way to the clone is open for the programs, and the files next to it are not.
find /keeper -mindepth 1 -maxdepth 1 -type f -exec chmod go= {} +
setpriv --reuid node --regid node --clear-groups mkdir -p /home/node/product
# The keeper comes back by itself. The team lead tries again until it answers.
while :; do
  baag keeper "$(id -g node)" || true
  sleep 2
done &
cd /home/node
HOME=/home/node exec setpriv --reuid node --regid node --clear-groups pi-roam.sh
