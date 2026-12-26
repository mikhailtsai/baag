#!/bin/sh
# Pi Roam listens only inside of the container. Compose offers this second port on the
# computer that runs it, and nowhere else.
socat TCP-LISTEN:8800,fork,reuseaddr TCP:127.0.0.1:8799 &
exec pi-roam server
