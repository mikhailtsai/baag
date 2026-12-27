#!/bin/sh
# The person has a shell of the keeper. Pi Roam and the programs run as users of their own,
# also when the person calls them, such as to sign in.
umask 022
name=$(basename "$0")
case $name in pi-roam) user=node ;; *) user=build ;; esac
[ "$(id -u)" = 0 ] || exec "/usr/local/bin/$name" "$@"
cd "/home/$user" || exit 1
HOME=/home/$user exec setpriv --reuid "$user" --regid "$user" --clear-groups "/usr/local/bin/$name" "$@"
