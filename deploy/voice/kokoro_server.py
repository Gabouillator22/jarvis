"""Voix Kokoro (Apache 2.0) calculée sur le serveur. Une demande JSON par ligne sur stdin, une réponse par ligne sur stdout."""
import base64, io, json, sys, wave
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro

models = Path(sys.argv[1])
out, sys.stdout = sys.stdout, sys.stderr  # rien d'autre que le protocole sur la sortie
kokoro = Kokoro(str(models / "kokoro-v1.0.int8.onnx"), str(models / "voices-v1.0.bin"))

for line in sys.stdin:
    req = json.loads(line)
    try:
        audio, rate = kokoro.create(req["text"], voice=req["voice"], lang="en-gb")
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
        res = {"id": req["id"], "audio": base64.b64encode(buffer.getvalue()).decode()}
    except Exception as e:  # une phrase ratée ne doit pas arrêter la voix
        res = {"id": req["id"], "error": str(e)}
    print(json.dumps(res), file=out, flush=True)
