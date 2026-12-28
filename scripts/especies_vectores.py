"""Prepara lo que el identificador necesita además de datos/especies.json.

- modelos/especies_vectores.bin: un vector BioCLIP (512 números en int8) por especie, en el mismo
  orden que especies.json. El móvil compara la foto con ellos.
- datos/especies_epoca.json: probabilidad de encontrar cada especie en Los Gallos en cada una de
  las 48 semanas del modelo geográfico de BirdNET (aves, anfibios, mamíferos, insectos…).

Uso (en un ordenador con Python; no lo ejecuta el robot semanal):
  pip install torch torchvision open_clip_torch onnxruntime numpy
  python scripts/especies_vectores.py taxa.csv.gz geomodelo.onnx geomodelo_etiquetas.txt etiquetas_audio.csv
taxa.csv.gz: https://inaturalist-open-data.s3.amazonaws.com/taxa.csv.gz
geomodelo:   https://github.com/birdnet-team/geomodel/releases/tag/v4.0
etiquetas_audio.csv: https://github.com/birdnet-team/birdnet-live-app (assets/models)
"""
import csv
import gzip
import json
import os
import sys

import numpy as np

from comun import CASA, DATOS, RAIZ, leer_json

RANGOS = ("kingdom", "phylum", "class", "order", "family", "genus")


def linajes(ruta, ids):
    """id de iNaturalist -> [reino, filo, clase, orden, familia, género, epíteto]."""
    filas = {}
    with gzip.open(ruta, "rt", encoding="utf-8") as f:
        for t in csv.DictReader(f, delimiter="\t"):
            filas[int(t["taxon_id"])] = t
    fuera = {}
    for i in ids:
        t = filas.get(i)
        if not t:
            continue
        porrango = {filas[int(a)]["rank"]: filas[int(a)]["name"] for a in t["ancestry"].split("/") if a and int(a) in filas}
        fuera[i] = [porrango.get(r, "") for r in RANGOS]
    return fuera


def vectores(especies, lin):
    import open_clip
    import torch
    modelo, _, _ = open_clip.create_model_and_transforms("hf-hub:imageomics/bioclip")
    modelo.eval()
    tok = open_clip.get_tokenizer("hf-hub:imageomics/bioclip")
    fuera = []
    with torch.no_grad():
        for i in range(0, len(especies), 128):
            textos = []
            for e in especies[i:i + 128]:
                nombre = " ".join([x for x in lin.get(e[0], []) if x] + [e[1].split()[-1]]) if e[0] in lin else e[1]
                textos += ["a photo of " + nombre + ".", "a photo of " + e[1] + "."]
            v = modelo.encode_text(tok(textos))
            v = v / v.norm(dim=-1, keepdim=True)
            v = v[0::2] + v[1::2]
            fuera.append((v / v.norm(dim=-1, keepdim=True)).numpy())
    return np.concatenate(fuera)


def epoca(especies, modelo, etiquetas):
    import onnxruntime as ort
    op = ort.SessionOptions()
    op.add_session_config_entry("session.disable_quant_qdq", "1")
    s = ort.InferenceSession(modelo, op)
    nombres = [x.rstrip("\n").split("\t")[1] for x in open(etiquetas, encoding="utf-8")]
    x = np.array([[CASA[0], CASA[1], w] for w in range(1, 49)], "float32")
    p = np.rint(s.run(None, {"input": x})[0] * 100).astype(int)
    return nombres, p


def main():
    taxa, geo, geo_et, audio_et = sys.argv[1:5]
    esp = leer_json("especies.json")["especies"]
    lin = linajes(taxa, {e[0] for e in esp})
    v = vectores(esp, lin)
    os.makedirs(os.path.join(RAIZ, "modelos"), exist_ok=True)
    np.clip(np.rint(v * 400), -127, 127).astype("int8").tofile(os.path.join(RAIZ, "modelos", "especies_vectores.bin"))
    nombres, p = epoca(esp, geo, geo_et)
    with open(audio_et, encoding="utf-8") as f:
        suenan = {r["sci_name"] for r in csv.DictReader(f, delimiter=";")}
    en_lista = {e[1] for e in esp}
    fuera = {n: p[:, i].tolist() for i, n in enumerate(nombres) if (n in en_lista or n in suenan) and p[:, i].max() >= 3}
    with open(os.path.join(DATOS, "especies_epoca.json"), "w", encoding="utf-8") as f:
        f.write('{"fuente":"BirdNET+ Geomodel V4.0","especies":{\n')
        f.write(",\n".join(json.dumps(k, ensure_ascii=False) + ":" + json.dumps(x, separators=(",", ":")) for k, x in sorted(fuera.items())))
        f.write("\n}}\n")
    print(len(esp), "vectores;", len(fuera), "especies con época")


if __name__ == "__main__":
    main()
