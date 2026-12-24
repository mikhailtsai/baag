# Keep runners online with systemd

[Pair a machine](local.md) · [Automatic work](../automatic-delivery.md) · [Own agents](../own-agent.md)

The optional [user service](../../examples/systemd/baag-runner@.service) runs one approved profile. Start one instance per role, for example `lessons-builder` and `lessons-browser`. The studio container has its own lifecycle.

1. Use the operating system account and checkout that will do the work. Pair [in the foreground](local.md#pair-a-machine). Verify the fingerprint and code as the project owner. Wait until the runner is visible and idle. Stop the foreground process with Ctrl+C. A recent session holds the identity for up to 45 seconds after its last heartbeat. An active lease can delay the handover longer.
2. From the checkout, install the template and edit a [private profile](../../examples/systemd/runner.env.example). In the commands below, change `lessons-builder` for each instance.

```sh
umask 077
mkdir -p "$HOME/.config/systemd/user" "$HOME/.config/baag/runners"
systemd-analyze --user verify examples/systemd/baag-runner@.service
install -m 644 examples/systemd/baag-runner@.service "$HOME/.config/systemd/user/"
profile="$HOME/.config/baag/runners/lessons-builder.env"
if [ ! -e "$profile" ]; then
  install -m 600 examples/systemd/runner.env.example "$profile"
fi
${EDITOR:-vi} "$profile"
```

3. Set the absolute checkout path, project URL, original runner name and exact harness (`local`, `pi`, `claude`, `agent`, `browser` or `checker`). Match the original model, instructions, resources, key directory and optional repository. Set `PATH` to find Node.js and any necessary CLI, Git or Docker binaries. Use absolute paths in the [environment file](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html#EnvironmentFile=). Shell expressions and `~` are not expanded. Keep secrets out of the file. For an own agent or checker set `BAAG_RUNNER_COMMAND` and the original `BAAG_RUNNER_MINUTES`. This service passes its environment to that program, so put its secrets in a file that only the program reads. Review credentials available to the service account before allowing charged work.
4. Start the service and confirm availability in **Implementation**.

```sh
systemctl --user daemon-reload
systemctl --user enable --now baag-runner@lessons-builder.service
systemctl --user status baag-runner@lessons-builder.service
journalctl --user -u baag-runner@lessons-builder.service -n 30 --no-pager
```

The runner starts in `BAAG_RUNNER_PAIRED_ONLY=1` mode. It can read the existing identity and poll for work. It cannot create a key, request pairing or print a pairing code. While the studio restarts, or when a proxy in front of it answers instead, the runner keeps waiting and logs the HTTP status once. If the process itself stops, the [service manager](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html#Restart=) retries. Exit 77 stops automatic restart. Check the account, address, profile and permissions. For a new profile repeat interactive pairing. After a revocation only an owner can authorize a replacement.

To keep the service running after logout and start it at boot, check `loginctl show-user "$USER" -p Linger`. Where the operator permits unattended use, [enable lingering](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html) with `loginctl enable-linger "$USER"`. This affects the entire account. Test after reboot. A sleeping laptop cannot accept work. Supervise any private tunnels separately.

Stop an idle instance before changing files, credentials, checkout or image. To remove its automatic startup use the following command.

```sh
systemctl --user disable --now baag-runner@lessons-builder.service
```

Stopping the service leaves the studio grant intact. Revoke it in the studio when retiring the machine. For a different supervisor, set `BAAG_RUNNER_PAIRED_ONLY=1`, run the original `node src/runner/client.ts` command with the same arguments and treat exit 77 as requiring an operator.

The standard suite tests the CLI with a synthetic project. On Linux with a user manager, `BAAG_TEST_SYSTEMD=1 node --test tests/runner-service.test.ts` also verifies the template and exercises a temporary user service through revocation without installing or enabling a unit.
