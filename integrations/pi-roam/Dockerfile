# Pi Roam with the plugin for Baag, Claude Code and Codex. The programs work inside of this
# container without asking, so give it only the product that they build.
FROM node:26-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium socat jq ripgrep \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g --no-fund --no-audit \
    @earendil-works/pi-roam@1.12.0 @anthropic-ai/claude-code@2.1.358 @openai/codex@0.180.0
ENV CHROMIUM_PATH=/usr/bin/chromium
COPY pi /etc/pi
COPY lead /opt/lead
COPY plugin /opt/baag
COPY start.sh /usr/local/bin/start.sh
RUN ln -s /opt/baag/work.ts /usr/local/bin/baag \
  && chmod 755 /opt/baag/work.ts /usr/local/bin/start.sh
USER node
WORKDIR /home/node
CMD ["start.sh"]
