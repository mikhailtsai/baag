FROM python:3.14-bookworm@sha256:79db614891363dab29381bf6fd091cad93450a35e6dc2305465e327d7796bb0d
WORKDIR /opt/decision
RUN pip install --no-cache-dir --only-binary=:all: onnxruntime==1.32.0 tokenizers==0.22.2 numpy==2.5.5
ARG BASE=https://huggingface.co/onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX/resolve/ca5daf3d11b6c4b3143b1f4602a2edfb64c3ad7e
RUN curl -fsSL --retry 3 "$BASE/tokenizer.json" -o tokenizer.json && \
    echo 'd0091a328b3441d754e481db5a390d7f3b8dabc6016869fd13ba350d23ddc4cd  tokenizer.json' | sha256sum -c - && \
    curl -fsSL --retry 3 "$BASE/onnx/model_int8.onnx" -o model.onnx && \
    echo '55614f3c7da74184742eaa0006b978744437aa91de9ba4913db42f94d7844a8f  model.onnx' | sha256sum -c -
COPY service.py .
USER 65534
CMD ["python", "-B", "service.py"]
