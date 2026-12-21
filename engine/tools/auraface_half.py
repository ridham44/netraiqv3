#!/usr/bin/env python3
"""Halves the AuraFace model file (260 MB -> 130 MB) without changing its results: the weights are stored as 16-bit
numbers and turned back into 32-bit when the model is loaded, so all calculations stay 32-bit (OpenCV cannot run a
model that computes in 16-bit). Checked on 23 staff photos: same embeddings (cosine 1.00000, scores within 0.0001).

    python tools/auraface_half.py models/face/auraface_glintr100.onnx      (needs: pip install onnx, in any Python)
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

src = sys.argv[1]
m = onnx.load(src)
g = m.graph
if any(t.name.endswith("__fp16") for t in g.initializer):
    print("already halved"); sys.exit(0)
inits, casts = [], []
for t in g.initializer:
    a = numpy_helper.to_array(t)
    if a.dtype == np.float32 and a.size > 1024:
        inits.append(numpy_helper.from_array(a.astype(np.float16), t.name + "__fp16"))
        casts.append(helper.make_node("Cast", [t.name + "__fp16"], [t.name], to=TensorProto.FLOAT, name=t.name + "__cast"))
    else:
        inits.append(t)
del g.initializer[:]
g.initializer.extend(inits)
nodes = list(g.node)
del g.node[:]
g.node.extend(casts + nodes)
onnx.save(m, src)
print(f"halved: {src}")
