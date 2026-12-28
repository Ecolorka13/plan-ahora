"""Lista de especies de la zona para el identificador (fotos y cantos).

Pide a iNaturalist qué plantas, hongos y animales se han observado cerca de Los Gallos
(60 km) y en la comarca amplia (150 km), y en qué meses. Guarda datos/especies.json.
No hace falta repetirlo cada semana: la fauna de la zona apenas cambia.
"""
import json
import os
import time
import urllib.parse

from comun import CASA, DATOS, hoy, pedir

API = "https://api.inaturalist.org/v1/"
KM_CERCA, KM_AMPLIO = 60, 150
MIN_AMPLIO = 3        # fuera de los 60 km, solo especies con 3 observaciones o más
ESPANA = 6774         # nombres comunes de España
GRUPOS = {
    "Plantae": "planta", "Fungi": "hongo", "Aves": "ave", "Mammalia": "mamifero", "Reptilia": "reptil",
    "Amphibia": "anfibio", "Actinopterygii": "pez", "Insecta": "insecto", "Arachnida": "aracnido",
    "Mollusca": "molusco", "Animalia": "animal",
}


def api(ruta, **p):
    url = API + ruta + "?" + urllib.parse.urlencode(p)
    for intento in range(5):
        try:
            time.sleep(1.1)   # iNaturalist pide no pasar de 60 consultas por minuto
            return json.loads(pedir(url, timeout=60))
        except Exception as e:
            print("  reintento", intento + 1, e)
            time.sleep(15 * (intento + 1))
    raise RuntimeError("iNaturalist no responde: " + url)


def recuento(radio, **extra):
    """Especies observadas en un radio: [(taxón, nº de observaciones)]."""
    lista, pag = [], 1
    while True:
        r = api("observations/species_counts", lat=CASA[0], lng=CASA[1], radius=radio, verifiable="true",
                locale="es", preferred_place_id=ESPANA, per_page=500, page=pag, **extra)
        lista += [(x["taxon"], x["count"]) for x in r["results"]]
        if not r["results"] or len(lista) >= r["total_results"]:
            return lista
        pag += 1


def foto_libre(taxon):
    """Foto con licencia Creative Commons de una especie cuya foto principal no la tiene."""
    r = json.loads(pedir("https://api.inaturalist.org/v2/observations?" + urllib.parse.urlencode({
        "taxon_id": taxon, "quality_grade": "research", "photo_license": "cc0,cc-by,cc-by-nc,cc-by-sa,cc-by-nc-sa",
        "order_by": "votes", "per_page": 3, "fields": "(photos:(url:!t,attribution:!t,license_code:!t))"}), timeout=60))
    for o in r["results"]:
        for f in o.get("photos", []):
            if f.get("license_code") and f.get("url"):
                return [f["url"].replace("/square.", "/medium."), f.get("attribution") or "", f["license_code"]]
    return None


def completar_fotos(filas):
    """Busca foto libre para las especies de los 60 km y para todos los vertebrados terrestres."""
    n = 0
    for x in filas:
        if x[7] or not (x[4] or x[3] in ("ave", "mamifero", "reptil", "anfibio")):
            continue
        time.sleep(1.1)
        try:
            x[7] = foto_libre(x[0])
            n += bool(x[7])
        except Exception as e:
            print("  sin foto:", x[1], e)
    print("Fotos libres añadidas:", n)


def binomio(t):
    """Nombre de especie («Género especie») o None si es género, híbrido, etc."""
    p = t["name"].split()
    if t["rank"] == "species" and len(p) == 2:
        return t["name"]
    if t["rank"] in ("subspecies", "variety", "form") and len(p) >= 3:
        return " ".join(p[:2])
    return None


def main():
    esp = {}

    def suma(lista, campo):
        for t, n in lista:
            nombre = binomio(t)
            grupo = GRUPOS.get(t.get("iconic_taxon_name"))
            if not nombre or not grupo:
                continue
            e = esp.setdefault(nombre, {"cerca": 0, "amplio": 0, "meses": [0] * 12, "taxon": t, "grupo": grupo})
            if t["rank"] == "species":
                e["taxon"] = t
            if isinstance(campo, int):
                e["meses"][campo] += n
            else:
                e[campo] += n

    suma(recuento(KM_CERCA), "cerca")
    print("Cerca:", len(esp))
    suma(recuento(KM_AMPLIO), "amplio")
    print("Con la comarca amplia:", len(esp))
    for m in range(12):
        suma(recuento(KM_AMPLIO, month=m + 1), m)
        print("Mes", m + 1, "hecho")

    filas = []
    for nombre, e in esp.items():
        if not e["cerca"] and e["amplio"] < MIN_AMPLIO:
            continue
        t = e["taxon"]
        f = t.get("default_photo") or {}
        foto = [f["medium_url"], f.get("attribution") or "", f["license_code"]] if f.get("license_code") and f.get("medium_url") else None
        comun = t.get("preferred_common_name") or ""
        ingles = t.get("english_common_name") or ""
        if comun and comun == ingles and " " in comun:
            comun = ""    # iNaturalist devuelve el inglés cuando no hay nombre español
        filas.append([t["id"], nombre, comun, e["grupo"], e["cerca"], max(e["amplio"], e["cerca"]), e["meses"], foto, t.get("wikipedia_url") or ""])
    completar_fotos(filas)
    guardar(filas)


def guardar(filas):
    filas.sort(key=lambda x: (-x[4], -x[5], x[1]))
    os.makedirs(DATOS, exist_ok=True)
    with open(os.path.join(DATOS, "especies.json"), "w", encoding="utf-8") as f:
        f.write('{"actualizado":"%s","fuente":"iNaturalist","km_cerca":%d,"km_amplio":%d,\n' % (hoy(), KM_CERCA, KM_AMPLIO))
        f.write('"campos":["id","cientifico","comun","grupo","cerca","amplio","meses","foto","wiki"],\n"especies":[\n')
        f.write(",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in filas))
        f.write("\n]}\n")
    print("Guardadas", len(filas), "especies;", sum(1 for x in filas if x[2]), "con nombre común;", sum(1 for x in filas if x[7]), "con foto libre")


if __name__ == "__main__":
    main()
