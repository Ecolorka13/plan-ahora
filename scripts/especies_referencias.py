"""Vectores BioCLIP medios de fotos de referencia (iNaturalist Open Data) de cada especie de datos/especies.json.

Mejora mucho el acierto respecto a comparar la foto solo con el nombre de la especie. Lee unos 36 GB en
streaming (no los guarda) y tarda alrededor de una hora. No lo ejecuta el robot semanal.

  pip install onnxruntime numpy pillow
  python scripts/especies_referencias.py taxa.csv.gz referencias.npz
Después: scripts/especies_vectores.py ... referencias.npz
"""
import collections
import csv
import gzip
import io
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

from comun import RAIZ, leer_json

S3 = "https://inaturalist-open-data.s3.amazonaws.com/"
OBS_POR_ESPECIE, FOTOS_POR_ESPECIE = 8, 5
HASTA = "2026"      # las observaciones de 2026 se reservan para medir el acierto
MEDIA = np.array([0.48145466, 0.4578275, 0.40821073], "float32")
DESV = np.array([0.26862954, 0.26130258, 0.27577711], "float32")


def filas(nombre):
    with urllib.request.urlopen(S3 + nombre) as r, gzip.open(r, "rt", encoding="utf-8") as f:
        next(f)
        for linea in f:
            yield linea.rstrip("\n").split("\t")


def ids_con_subespecies(taxa):
    ids = {e[0]: e[0] for e in leer_json("especies.json")["especies"]}
    base = set(ids)
    with gzip.open(taxa, "rt", encoding="utf-8") as f:
        for t in csv.DictReader(f, delimiter="\t"):
            if t["rank"] in ("subspecies", "variety", "form"):
                for a in t["ancestry"].split("/"):
                    if a and int(a) in base:
                        ids[int(t["taxon_id"])] = int(a)
    return {str(k): v for k, v in ids.items()}


def elegir_fotos(ids):
    obs, n = {}, collections.Counter()
    for f in filas("observations.csv.gz"):      # uuid, observador, lat, lon, precisión, taxón, calidad, fecha
        e = ids.get(f[5])
        if e and f[6] == "research" and f[2] and 30 < float(f[2]) < 60 and -12 < float(f[3]) < 30 and f[7] < HASTA and n[e] < OBS_POR_ESPECIE:
            n[e] += 1
            obs[f[0]] = e
    fotos = collections.defaultdict(list)
    for f in filas("photos.csv.gz"):            # uuid, foto, observación, observador, extensión, licencia, ancho, alto, posición
        e = obs.get(f[2])
        if e and f[8] == "0" and len(fotos[e]) < FOTOS_POR_ESPECIE:
            fotos[e].append((f[1], f[4]))
    return [(e, *x) for e, v in fotos.items() for x in v]


def preparar(j):
    e, foto, ext = j
    try:
        with urllib.request.urlopen(f"{S3}photos/{foto}/small.{ext}", timeout=20) as r:
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(r.read()))).convert("RGB")
        lado = min(im.size)
        x, y = (im.width - lado) // 2, (im.height - lado) // 2
        im = im.crop((x, y, x + lado, y + lado)).resize((224, 224), Image.Resampling.BICUBIC)
        return e, ((np.asarray(im, "float32") / 255 - MEDIA) / DESV).transpose(2, 0, 1)
    except Exception:
        return None


def main():
    trabajo = elegir_fotos(ids_con_subespecies(sys.argv[1]))
    modelo = ort.InferenceSession(RAIZ + "/modelos/vida.onnx")
    taxones, vectores = [], []
    with ThreadPoolExecutor(24) as hilos:
        for i in range(0, len(trabajo), 64):
            lote = [x for x in hilos.map(preparar, trabajo[i:i + 64]) if x]
            if lote:
                v = modelo.run(None, {"pixel_values": np.stack([x[1] for x in lote])})[0]
                taxones += [x[0] for x in lote]
                vectores.append((v / np.linalg.norm(v, axis=1, keepdims=True)).astype("float16"))
    np.savez(sys.argv[2], T=np.array(taxones), V=np.concatenate(vectores))
    print(len(taxones), "fotos de", len(set(taxones)), "especies")


if __name__ == "__main__":
    main()
