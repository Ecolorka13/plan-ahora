"""Busca una miniatura para cada ficha (campo «foto»). Todo gratis y sin copiar imágenes al repositorio.

Orden, de más a menos fiable:
  1. Foto que la propia ficha de OpenStreetMap enlaza (wikimedia_commons / image).
  2. Foto principal en Wikidata (P18) o en su artículo de Wikipedia.
  3. Imagen de portada de su propia web (og:image / JSON-LD), sin logos. Para eventos: el cartel de su página.
  4. Foto de Wikimedia Commons hecha en ese mismo punto cuyo título nombra el sitio.
Si no hay nada, la app pone el icono de su palabra clave.

La caché (datos/cache_fotos.json) guarda lo encontrado; lo que no tenía foto se vuelve a mirar al mes.
Uso: python scripts/fotos.py
"""
import json
import os
import re
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from html import unescape
from urllib.parse import quote, unquote, urljoin, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comun import guardar_json, hoy, leer_json, pedir  # noqa: E402

MAX_WEB = int(os.environ.get("MAX_WEBS_FOTOS", "500"))
REPETIR_SIN_FOTO_DIAS = 28
EXT_OK = re.compile(r"\.(jpe?g|png|webp)$", re.I)
NO_FOTO = re.compile(r"(apuesta|casino|slot|poker|betting|viagra|cbd|prestamo|loan|crypto|logo|icon|favicon|sprite|placeholder|default|escudo|blank|avatar|banner-cookie|loading|\.svg|\.gif)", re.I)
NO_COMMONS = re.compile(r"(map|mapa|plano|logo|escudo|bandera|flag|coat.of.arms|locator|location|diagram|\.svg|\.pdf|\.tif)", re.I)
REDES = re.compile(r"(facebook\.com|instagram\.com|fb\.me|tripadvisor|booking\.com|google\.[a-z.]+/maps|goo\.gl|wa\.me|twitter\.com|x\.com|tiktok)", re.I)
# En un pueblo, una foto hecha allí solo vale si es del pueblo (no una roca, un animal o una máquina de la zona)
DE_PUEBLO = re.compile(r"\b(vista|panoramica?|iglesia|ermita|plaza|calle|puente|castillo|aldea|pueblo)\b")
VACIAS = {"de", "del", "la", "las", "el", "los", "y", "en", "a", "al", "da", "do", "das", "dos", "e"}


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "").lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def api(url):
    return json.loads(pedir(url, timeout=30))


# ---------- formatos de la foto ----------

def de_commons(archivo, credito="Wikimedia Commons"):
    archivo = unquote(archivo).replace("File:", "").replace("Archivo:", "").replace("_", " ").strip()
    if not archivo or NO_COMMONS.search(archivo) or not EXT_OK.search(archivo):
        return None
    q = quote(archivo.replace(" ", "_"))
    return {"mini": f"https://commons.wikimedia.org/wiki/Special:FilePath/{q}?width=240",
            "grande": f"https://commons.wikimedia.org/wiki/File:{q}", "credito": credito}


def de_web(img, credito):
    if not img or NO_FOTO.search(img) or not img.startswith("http"):
        return None
    sin = re.sub(r"^https?://", "", img)
    return {"mini": f"https://wsrv.nl/?url={quote(sin, safe='')}&w=240&h=240&fit=cover&output=webp&q=70",
            "grande": img, "credito": credito}


def de_osm(x):
    c = x.get("commons") or ""
    if c.startswith("File:"):
        return de_commons(c)
    i = x.get("imagen") or ""
    m = re.search(r"commons\.wikimedia\.org/wiki/(?:File|Archivo):(.+)$", i)
    if m:
        return de_commons(m.group(1))
    if i.startswith("File:"):
        return de_commons(i)
    if re.match(r"https?://", i) and EXT_OK.search(urlparse(i).path):
        return de_web(i, "OpenStreetMap")
    return None


# ---------- Wikidata y Wikipedia (por lotes) ----------

def wikidata_p18(ids):
    salida = {}
    ids = sorted(set(i for i in ids if re.fullmatch(r"Q\d+", i or "")))
    for k in range(0, len(ids), 50):
        try:
            d = api("https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|sitelinks&ids="
                    + "|".join(ids[k:k + 50]))
        except Exception as e:  # noqa: BLE001
            print("Aviso Wikidata:", str(e)[:150], file=sys.stderr)
            continue
        for q, ent in (d.get("entities") or {}).items():
            p18 = ((ent.get("claims") or {}).get("P18") or [])
            if p18:
                salida[q] = ("img", p18[0]["mainsnak"].get("datavalue", {}).get("value"))
            elif (ent.get("sitelinks") or {}).get("eswiki"):
                salida[q] = ("wiki", "es:" + ent["sitelinks"]["eswiki"]["title"])
        time.sleep(0.5)
    return salida


def wikipedia_imagen(titulos):
    """titulos: {'es:Título', 'pt:Título'} -> {'es:Título': archivo}"""
    salida, por_lengua = {}, {}
    for t in titulos:
        lengua, _, titulo = t.partition(":") if ":" in t else ("es", "", t)
        por_lengua.setdefault(lengua, []).append(titulo)
    for lengua, lista in por_lengua.items():
        if not re.fullmatch(r"[a-z]{2,3}", lengua):
            continue
        for k in range(0, len(lista), 40):
            lote = lista[k:k + 40]
            try:
                d = api(f"https://{lengua}.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages"
                        f"&piprop=name&pilicense=free&titles=" + quote("|".join(lote)))
            except Exception as e:  # noqa: BLE001
                print("Aviso Wikipedia:", str(e)[:150], file=sys.stderr)
                continue
            q = d.get("query", {})
            alias = {x["to"]: x["from"] for x in q.get("normalized", []) + q.get("redirects", [])}
            for p in (q.get("pages") or {}).values():
                if p.get("pageimage"):
                    t = p["title"]
                    while t in alias and alias[t] != t:
                        t = alias[t]
                    salida[f"{lengua}:{t}"] = p["pageimage"]
            time.sleep(0.5)
    return salida


# ---------- foto de portada de una web ----------

def imagen_de_pagina(url):
    htm = pedir(url, timeout=15)[:1_500_000]
    candidatos = []
    for patron in (r'<meta[^>]+(?:property|name)=["\'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["\'][^>]*>',
                   r'<link[^>]+rel=["\']image_src["\'][^>]*>'):
        for tag in re.findall(patron, htm, re.I):
            m = re.search(r'(?:content|href)=["\']([^"\']+)', tag, re.I)
            if m:
                candidatos.append(unescape(m.group(1)).strip())
    for bloque in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', htm, re.S | re.I):
        try:
            datos = json.loads(bloque.strip())
        except Exception:  # noqa: BLE001
            continue
        pila = [datos]
        while pila:
            n = pila.pop()
            if isinstance(n, list):
                pila.extend(n)
            elif isinstance(n, dict):
                img = n.get("image")
                if isinstance(img, str):
                    candidatos.append(img)
                elif isinstance(img, dict) and img.get("url"):
                    candidatos.append(img["url"])
                elif isinstance(img, list):
                    candidatos.extend(i if isinstance(i, str) else (i or {}).get("url", "") for i in img)
                pila.extend(v for k, v in n.items() if k in ("@graph", "mainEntity", "subjectOf"))
    for c in candidatos:
        c = urljoin(url, c)
        if c.startswith("http") and not NO_FOTO.search(c):
            return c
    return None


# ---------- foto de Commons hecha en ese punto ----------

def palabras_nombre(nombre):
    return [w for w in re.findall(r"[a-z0-9]+", norm(nombre)) if len(w) >= 3 and w not in VACIAS]


def commons_cerca(x):
    pal = palabras_nombre(x.get("nombre"))
    if not pal:
        return None
    radio = 300 if x.get("categoria") in ("visitar", "museo", "comer", "copas", "productor") else 800
    d = api("https://commons.wikimedia.org/w/api.php?action=query&format=json&list=geosearch&gsnamespace=6"
            f"&gslimit=40&gsradius={radio}&gscoord={x['lat']}|{x['lon']}")
    necesarias = min(2, len(pal))
    mejor, puntos_mejor = None, 0
    for r in d.get("query", {}).get("geosearch", []):
        titulo = norm(r["title"])
        puntos = sum(1 for w in pal if re.search(r"\b" + re.escape(w), titulo))
        if x.get("categoria") == "pueblo":
            entero = r"\b" + r"\W+(?:\w+\W+)?".join(map(re.escape, pal)) + r"(?![a-z])"
            limpio = re.sub(r"^file:|_", " ", titulo).strip()
            donde = re.search(entero, limpio)
            if not donde or not (re.match(r"(?:(?:el|la|los|las)\W+)?$", limpio[:donde.start()]) or DE_PUEBLO.search(limpio[:donde.start()])):
                continue
        if puntos >= necesarias and puntos > puntos_mejor and not NO_COMMONS.search(r["title"]):
            mejor, puntos_mejor = r["title"], puntos
    return de_commons(mejor) if mejor else None


# ---------- todo junto ----------

def main():
    archivos = {
        "siempre.json": [("planes", "sitio")], "escapadas.json": [("lugares", "sitio")],
        "pueblos.json": [("lugares", "sitio")], "destinos.json": [("destinos", "sitio")], "temporada.json": [("temporada", "temporada")],
        "eventos.json": [("eventos", "evento"), ("especiales", "evento"), ("anuales", "evento")],
        "manual.json": [("planes", "sitio"), ("eventos", "evento")],
    }
    datos = {a: leer_json(a, {}) or {} for a in archivos}
    fichas = []
    for a, listas in archivos.items():
        for clave, tf in listas:
            for x in datos[a].get(clave, []) or []:
                fid = x.get("id") or (x.get("titulo") or x.get("nombre") or "") + "|" + str(x.get("inicio") or "")
                fichas.append((fid, x, tf))

    cache = leer_json("cache_fotos.json", {}) or {}
    hoy_d = date.fromisoformat(hoy())

    def clave_fuente(x):
        return ("v2|" if x.get("categoria") in ("comer", "copas", "productor", "pueblo") else "") + "|".join(str(x.get(k) or "") for k in ("commons", "imagen", "wikidata", "wikipedia", "web", "url", "nombre", "foto_manual"))

    pendientes = []
    for fid, x, tf in fichas:
        c = cache.get(fid)
        if c and c.get("k") == clave_fuente(x) and (c.get("f") or (hoy_d - date.fromisoformat(c["t"])).days < REPETIR_SIN_FOTO_DIAS):
            continue
        pendientes.append((fid, x, tf))
    print(f"Fotos: {len(fichas) - len(pendientes)} de la caché, {len(pendientes)} por buscar")

    encontradas = {}
    # 0. foto puesta a mano (campo foto_manual: archivo de Commons o URL de imagen)
    for fid, x, tf in pendientes:
        fm = x.get("foto_manual")
        if fm:
            encontradas[fid] = de_commons(fm) if not fm.startswith("http") else de_web(fm, "web")
    # 1. OpenStreetMap
    for fid, x, tf in pendientes:
        if fid not in encontradas:
            f = de_osm(x)
            if f:
                encontradas[fid] = f
    # 2. Wikidata / Wikipedia
    falta = [(fid, x, tf) for fid, x, tf in pendientes if fid not in encontradas]
    p18 = wikidata_p18([x.get("wikidata") for _, x, _ in falta])
    titulos = {}
    for fid, x, tf in falta:
        w = x.get("wikipedia")
        if not w and (x.get("wikidata") in p18) and p18[x["wikidata"]][0] == "wiki":
            w = p18[x["wikidata"]][1]
        m = re.match(r"https?://([a-z]{2})\.wikipedia\.org/wiki/(.+)$", x.get("fuente_url") or "")
        if not w and m:
            w = f"{m.group(1)}:{unquote(m.group(2)).replace('_', ' ')}"
        if w:
            titulos[fid] = w if re.match(r"^[a-z]{2,3}:", w) else "es:" + w
    imgs_wiki = wikipedia_imagen(set(titulos.values()))
    for fid, x, tf in falta:
        q = p18.get(x.get("wikidata"))
        f = de_commons(q[1]) if q and q[0] == "img" and q[1] else None
        if not f and fid in titulos:
            archivo = imgs_wiki.get(titulos[fid])
            f = de_commons(archivo, "Wikipedia") if archivo else None
        if f:
            encontradas[fid] = f
    # 3. monumentos y naturaleza: mejor una foto de Commons hecha allí que la portada de la web del ayuntamiento
    def por_commons(lista):
        for fid, x, tf in lista:
            try:
                f = commons_cerca(x)
            except Exception as e:  # noqa: BLE001
                print("Aviso Commons:", str(e)[:120], file=sys.stderr)
                f = None
            if f:
                encontradas[fid] = f
            time.sleep(0.2)
    negocio = lambda x: x.get("categoria") in ("comer", "copas", "productor")  # noqa: E731
    por_commons([(fid, x, tf) for fid, x, tf in pendientes
                 if fid not in encontradas and tf == "sitio" and x.get("lat") is not None and not negocio(x)])
    # 4. web propia o página del evento (en paralelo, con límite)
    falta = [(fid, x, tf) for fid, x, tf in pendientes if fid not in encontradas]
    webs = []
    for fid, x, tf in falta:
        u = x.get("url") if tf == "evento" else x.get("web")
        if u and re.match(r"https?://", u) and not REDES.search(u):
            webs.append((fid, u, tf))
    webs = webs[:MAX_WEB]

    def mirar(t):
        fid, u, tf = t
        try:
            return fid, u, imagen_de_pagina(u)
        except Exception:  # noqa: BLE001
            return fid, u, None

    with ThreadPoolExecutor(max_workers=6) as ex:
        resultados = list(ex.map(mirar, webs))
    # una imagen que se repite en varios eventos distintos es la genérica de la web (logo, portada), no su cartel
    nombre_de = {fid: norm(x.get("titulo") or x.get("nombre")) for fid, x, _ in fichas}
    usos = {}
    for fid, u, img in resultados:
        if img:
            usos.setdefault(img, set()).add(nombre_de.get(fid))
    for fid, u, img in resultados:
        if img and len(usos[img]) == 1:
            tf = next(t for f2, _, t in webs if f2 == fid)
            encontradas[fid] = de_web(img, "web del evento" if tf == "evento" else "su web")
    # (bares y restaurantes: nada de fotos «de la zona»; un «Kiosco Plaza San Pedro» no es la iglesia de San Pedro)

    for fid, x, tf in pendientes:
        cache[fid] = {"k": clave_fuente(x), "f": encontradas.get(fid), "t": hoy()}
    con = 0
    for fid, x, tf in fichas:
        f = (cache.get(fid) or {}).get("f")
        if f:
            x["foto"] = f
            con += 1
        else:
            x.pop("foto", None)
    for a in archivos:
        if datos[a]:
            guardar_json(a, datos[a])
    vivos = {fid for fid, _, _ in fichas}
    guardar_json("cache_fotos.json", {k: v for k, v in cache.items() if k in vivos})
    print(f"Fichas con foto: {con} de {len(fichas)} (nuevas esta vez: {len(encontradas)})")


if __name__ == "__main__":
    main()
