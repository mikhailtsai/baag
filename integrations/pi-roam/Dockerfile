# Pi Roam with the plugin for Baag, Claude Code and Codex. The programs work inside of this
# container without asking, so give it only the product that they build.
FROM node:26-bookworm
# A Docker service can work with any umask, so the image sets its own.
RUN umask 022 && apt-get update \
  && apt-get install -y --no-install-recommends chromium socat jq ripgrep \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g --no-fund --no-audit \
    @earendil-works/pi-roam@1.12.0 @anthropic-ai/claude-code@2.1.358 @openai/codex@0.180.0
ENV CHROMIUM_PATH=/usr/bin/chromium
# Four users keep apart what must not meet. The keeper is root inside of the container, with
# the few rights that compose.yaml names: it has the key of Baag and the right to publish.
# `node` runs Pi Roam, `build` the programs with their sign-ins, `check` the tests.
# SSH looks for its keys in the home that the list of users names.
RUN useradd --uid 1001 --user-group --create-home build \
  && useradd --uid 1002 --user-group --no-create-home check \
  && sed -i 's|^\(root:.*\):/root:|\1:/keeper:|' /etc/passwd \
  && mkdir -p /keeper /work /run/baag && chmod 711 /keeper && chmod 700 /home/node /home/build
ENV BAAG_USERS=1001,1002 BAAG_WORK=/work HOME=/keeper
COPY pi /etc/pi
COPY lead /opt/lead
COPY plugin /opt/baag
COPY start.sh pi-roam.sh move.sh /usr/local/bin/
COPY as-user.sh /usr/local/sbin/pi-roam
COPY as-user.sh /usr/local/sbin/claude
COPY as-user.sh /usr/local/sbin/codex
RUN ln -s /opt/baag/command.ts /usr/local/bin/baag \
  && chmod 755 /opt/baag/command.ts /usr/local/bin/*.sh /usr/local/sbin/* \
  && echo 'umask 022' >> /etc/bash.bashrc \
  && find /etc /opt /usr/local ! -type l -perm /022 -exec chmod go-w {} +
WORKDIR /keeper
CMD ["start.sh"]
