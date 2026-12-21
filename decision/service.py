"""Offline, stateless pairwise NLI. Only accessible on the private Compose network."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer

import numpy as np
from onnxruntime import InferenceSession, SessionOptions
from tokenizers import Tokenizer

config = SessionOptions()
config.intra_op_num_threads = 2
tokenizer = Tokenizer.from_file("tokenizer.json")
tokenizer.no_truncation()
model = InferenceSession("model.onnx", config, providers=["CPUExecutionProvider"])
labels = ("entailment", "neutral", "contradiction")


def classify(premise, hypothesis):
    pair = tokenizer.encode(premise, hypothesis)
    if len(pair.ids) > 512:
        raise ValueError("Input too long")
    values = {"input_ids": pair.ids, "attention_mask": pair.attention_mask,
              "token_type_ids": pair.type_ids}
    inputs = {item.name: np.asarray([values[item.name]], dtype=np.int64)
              for item in model.get_inputs()}
    logits = model.run(None, inputs)[0][0]
    scores = np.exp(logits - np.max(logits))
    return dict(zip(labels, (scores / scores.sum()).tolist(), strict=True))


class Service(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def respond(self, status, data):
        body = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.respond(200 if self.path == "/health" else 404, {})

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", 0))
            if self.path != "/compare" or not 0 < size <= 32768:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            self.respond(200, classify(data["premise"], data["hypothesis"]))
        except (KeyError, ValueError, TypeError):
            self.respond(422, {"error": "invalid input"})
        except Exception:
            self.respond(503, {"error": "inference failed"})


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 8090), Service).serve_forever()
