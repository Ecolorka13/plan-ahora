"""Prepara lo que el identificador necesita además de datos/especies.json.

- modelos/especies_vectores.bin: un vector BioCLIP (512 números en int8) por especie, en el mismo
  orden que especies.json: nombre científico + fotos de referencia. El móvil compara la foto con ellos.
  La escala que imprime al final tiene que ser la constante ESCALA de identificar.js.
- datos/especies_epoca.json: probabilidad de encontrar cada especie en Los Gallos en cada una de
  las 48 semanas del modelo geográfico de BirdNET (aves, anfibios, mamíferos, insectos…).

Uso (en un ordenador con Python; no lo ejecuta el robot semanal):
  pip install torch torchvision open_clip_torch onnxruntime numpy
  python scripts/especies_vectores.py taxa.csv.gz geomodelo.onnx geomodelo_etiquetas.txt etiquetas_audio.csv referencias.npz
taxa.csv.gz: https://inaturalist-open-data.s3.amazonaws.com/taxa.csv.gz
geomodelo:   https://github.com/birdnet-team/geomodel/releases/tag/v4.0
referencias.npz: lo crea scripts/especies_referencias.py
etiquetas_audio.csv: https://github.com/birdnet-team/birdnet-live-app (assets/models)
"""
import csv
import gzip
import json
import os
import sys

import numpy as np

from comun import CASA, DATOS, RAIZ, leer_json

PESO_FOTOS = 0.8     # medido con 534 fotos de 2026: 77 % entre las cinco primeras (67 % solo con el nombre)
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


def con_fotos(texto, especies, ruta):
    """Suma a cada vector de nombre la media de sus fotos de referencia, centrada en la media general."""
    z = np.load(ruta)
    pos = {e[0]: i for i, e in enumerate(especies)}
    suma, n = np.zeros_like(texto), np.zeros(len(especies), "float32")
    for t, v in zip(z["T"].tolist(), z["V"].astype("float32")):
        if t in pos:
            suma[pos[t]] += v
            n[pos[t]] += 1
    hay = n > 0
    media = suma / np.maximum(np.linalg.norm(suma, axis=1, keepdims=True), 1e-9)
    media[hay] -= media[hay].mean(0)
    return texto + PESO_FOTOS * media * np.sqrt(n / (n + 1))[:, None]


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
    taxa, geo, geo_et, audio_et, refs = sys.argv[1:6]
    esp = leer_json("especies.json")["especies"]
    lin = linajes(taxa, {e[0] for e in esp})
    v = con_fotos(vectores(esp, lin), esp, refs)
    escala = 127 / np.abs(v).max()
    os.makedirs(os.path.join(RAIZ, "modelos"), exist_ok=True)
    np.rint(v * escala).astype("int8").tofile(os.path.join(RAIZ, "modelos", "especies_vectores.bin"))
    nombres, p = epoca(esp, geo, geo_et)
    with open(audio_et, encoding="utf-8") as f:
        suenan = {r["sci_name"] for r in csv.DictReader(f, delimiter=";")}
    en_lista = {e[1] for e in esp}
    fuera = {n: p[:, i].tolist() for i, n in enumerate(nombres) if (n in en_lista or n in suenan) and p[:, i].max() >= 3}
    with open(os.path.join(DATOS, "especies_epoca.json"), "w", encoding="utf-8") as f:
        f.write('{"fuente":"BirdNET+ Geomodel V4.0","especies":{\n')
        f.write(",\n".join(json.dumps(k, ensure_ascii=False) + ":" + json.dumps(x, separators=(",", ":")) for k, x in sorted(fuera.items())))
        f.write("\n}}\n")
    print(len(esp), "vectores;", len(fuera), "especies con época; ESCALA =", round(float(escala), 3))


if __name__ == "__main__":
    main()
