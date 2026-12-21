FROM python:3.14-bookworm@sha256:79db614891363dab29381bf6fd091cad93450a35e6dc2305465e327d7796bb0d AS assets
WORKDIR /assets
ARG TARGETARCH
RUN test "$TARGETARCH" = amd64 && \
    curl -fsSL --retry 3 https://github.com/ggml-org/llama.cpp/releases/download/b13578/llama-b13578-bin-ubuntu-x64.tar.gz -o /tmp/llama.tar.gz && \
    echo '5c821a3f102c46c41c00c496cfdff109356f075a1d83bc3178d181a261233433  /tmp/llama.tar.gz' | sha256sum -c - && \
    tar -xzf /tmp/llama.tar.gz --strip-components=1 && test -x ./llama-server
RUN curl -fsSL --retry 3 https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/90862c4b9d2787eaed51d12237eafdfe7c5f6077/Qwen3-1.7B-Q8_0.gguf -o draft.gguf && \
    echo '061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a  draft.gguf' | sha256sum -c -

FROM ubuntu:24.04@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 libcurl4t64 curl && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/generation
COPY --from=assets /assets .
ENV LD_LIBRARY_PATH=/opt/generation
RUN ./llama-server --version
USER 65534
CMD ["./llama-server","--host","0.0.0.0","--port","8091","-m","draft.gguf","--alias","qwen3-1.7b-local","-t","4","-c","4096","-np","1","--reasoning","off","--no-webui","--log-disable"]
