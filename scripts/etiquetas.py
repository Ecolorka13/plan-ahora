"""Pone a cada ficha sus palabras clave ocultas (campo «etiquetas») para el buscador.

Tres capas, de más a menos segura:
  1. Reglas fijas con lo que ya sabemos de cada ficha (tipo de OpenStreetMap, perros, cocina, texto…).
  2. Gemini (gratis, si existe GEMINI_API_KEY): elige SOLO de la lista de datos/palabras_clave.json
     y solo cuando hay base. Se guarda en datos/cache_etiquetas.json para no repetir cada semana.
  3. Las que pones tú a mano (formulario «Añadir un plan» o el campo etiquetas_manual).

Uso: python scripts/etiquetas.py [--sin-gemini]
"""
import hashlib
import json
import os
import re
import sys
import time
import unicodedata

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from comun import guardar_json, leer_json, pedir  # noqa: E402

GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
MAX_LLAMADAS = int(os.environ.get("MAX_LLAMADAS_ETIQUETAS", "45"))
POR_LLAMADA = 40
PAUSA = 7  # segundos entre llamadas (límite gratuito por minuto)


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "").lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def vocabulario():
    d = leer_json("palabras_clave.json", {}) or {}
    return {p["id"]: p for p in d.get("palabras", [])}


# ---------- 1. reglas fijas ----------

POR_TIPO = {
    "Restaurante": ["comer"], "Bar": ["tapas"], "Pub": ["tapas"], "Cafetería": ["cafe"], "Terraza": ["terraza", "tapas"],
    "Museo": ["museos", "lluvia"], "Galería de arte": ["arte", "lluvia"],
    "Castillo": ["castillos", "patrimonio", "fotografia"], "Fortaleza": ["castillos", "patrimonio", "fotografia"],
    "Torre": ["castillos", "patrimonio"], "Muralla": ["castillos", "patrimonio"],
    "Monasterio": ["iglesias", "patrimonio"], "Templo histórico": ["iglesias", "patrimonio"],
    "Ruinas": ["arqueologia", "patrimonio"], "Yacimiento arqueológico": ["arqueologia", "patrimonio"],
    "Tumba histórica": ["arqueologia", "patrimonio"], "Monumento": ["patrimonio"], "Puerta histórica": ["patrimonio"],
    "Puente histórico": ["patrimonio"], "Acueducto": ["patrimonio"], "Molino de agua": ["patrimonio", "agua"],
    "Mina histórica": ["minas", "patrimonio"], "Pozo minero": ["minas", "patrimonio"],
    "Cueva": ["cuevas", "lluvia"], "Mirador": ["miradores", "atardecer", "fotografia", "estrellas", "gratis"],
    "Cumbre": ["miradores", "rutas", "atardecer", "fotografia", "estrellas", "gratis"],
    "Ruta de senderismo": ["rutas", "naturaleza", "gratis"], "Ruta en bici": ["bici", "gratis"],
    "Ruta en bici de montaña": ["bici", "gratis"], "Espacio natural": ["naturaleza", "rutas", "gratis"],
    "Área de picnic": ["picnic", "naturaleza", "con-ninos", "gratis"], "Fuente": ["agua", "gratis"],
    "Embalse": ["agua", "fotografia"], "Río": ["agua"], "Cascada": ["agua", "fotografia"],
    "Piscina": ["bano", "con-ninos"], "Playa": ["bano", "agua"], "Zoo": ["fauna", "con-ninos"],
    "Parque temático": ["con-ninos"],
    "Carnicería y chacinas": ["jamon", "productores"], "Jamones e ibéricos": ["jamon", "productores"],
    "Quesería": ["queso", "productores"], "Dulces artesanos": ["dulces", "productores"],
    "Vinos": ["vino", "productores"], "Productos de la tierra": ["productores"], "Miel": ["miel", "productores"],
}
# sitios al aire libre donde se puede ir con perro (salvo que OpenStreetMap diga lo contrario)
AIRE_LIBRE_PERRO = {"Ruta de senderismo", "Ruta en bici", "Ruta en bici de montaña", "Mirador", "Cumbre", "Espacio natural",
                    "Área de picnic", "Fuente", "Embalse", "Río", "Cascada", "Ruinas", "Yacimiento arqueológico"}
COCINA = {"tapas": ["tapas"], "coffee_shop": ["cafe"], "breakfast": ["cafe"], "churro": ["cafe", "dulces"],
          "cake": ["dulces"], "tea": ["cafe"]}

# palabras en el texto (nombre, tipo, descripción) -> etiqueta. Sin tildes y con límites de palabra.
TEXTO = [
    (r"\b(guisos?|potajes?|cocidos?|pucheros?|migas|caldereta|cuchara|comida casera)\b", "cuchareo"),
    (r"\b(tapas?|tapeo|tapear)\b", "tapas"),
    (r"\b(jamon(es)?|iberic[oa]s?|chacinas?|embutidos?|secaderos?|montanera|matanzas?)\b", "jamon"),
    (r"\b(quesos?|queseria)\b", "queso"), (r"\b(miel|apicultor)", "miel"),
    (r"\b(vinos?|bodegas?|mosto|licor(es)?|aguardiente)\b", "vino"),
    (r"\b(dulces?|pasteleria|reposteria|obrador)\b", "dulces"),
    (r"\b(setas?|micologic[oa]s?|micologia|gurumelos?|hongos)\b", "setas"),
    (r"\b(castanas?|castanar(es)?|castanos?|tostons)\b", "castanas"),
    (r"\b(jornadas? gastronomic|degustacion|ruta de la tapa|showcooking|gastronomic)", "gastronomia"),
    (r"\b(castillo|fortaleza|castelo|alcazaba|muralla)", "castillos"),
    (r"\b(museo|museu|centro de interpretacion)", "museos"),
    (r"\b(iglesia|ermita|mezquita|monasterio|convento|santuario|capilla|igreja)", "iglesias"),
    (r"\b(yacimiento|dolmen|necropolis|romano|romana|arqueologic|megalitic)", "arqueologia"),
    (r"\b(minas?|mineros?|minera|mineria)\b", "minas"), (r"\b(cuevas?|grutas?)\b", "cuevas"),
    (r"\b(visitas? guiadas?|rutas? guiadas?|visita teatralizada|guiad[oa]s?)\b", "visitas-guiadas"),
    (r"\b(exposicion|galeria de arte|muestra de|pintura|escultura)", "arte"),
    (r"\b(senderismo|sendero|ruta a pie|montanismo|caminata|trekking|ruta vertical)", "rutas"),
    (r"\b(bici|bicicleta|btt|mtb|ciclismo|cicloturis)", "bici"),
    (r"\b(mirador|miradouro)", "miradores"),
    (r"\b(cascadas?|chorreras?|arroyos?|rio|embalse|fuente)\b", "agua"),
    (r"\b(piscinas?|charcos?|poza|playa fluvial|bano)\b", "bano"),
    (r"\b(merendero|area recreativa|picnic)", "picnic"),
    (r"\b(aves|grullas|ciervos?|berrea|ornitolog|fauna)\b", "fauna"),
    (r"\b(estrellas|astronomi|via lactea|perseidas|geminidas|cuadrantidas|starlight|dark sky)", "estrellas"),
    (r"\b(ferias?)\b", "ferias"),
    (r"\b(fiestas?|verbena|velada|candelas|patronales)\b", "fiestas"),
    (r"\b(romerias?|cruces de mayo|cruz de mayo)\b", "romerias"),
    (r"\b(navidad|naviden[oa]|belen(es)?|zambombas?|reyes magos|cabalgata|nochevieja)\b", "navidad"),
    (r"\b(carnaval(es)?|chirigota|comparsa)\b", "carnaval"),
    (r"\b(semana santa|procesion(es)?|cofradia)\b", "semana-santa"),
    (r"\b(mercados?|mercadillos?|artesania|rastro)\b", "mercados"),
    (r"\b(concierto|musica|banda de musica|coro|recital|orquesta|festival)", "musica"),
    (r"\b(flamenco|fandangos?|cante|sevillanas|rehiletes)\b", "flamenco"),
    (r"\b(teatro|cine|titeres|espectaculo|monologo)", "teatro"),
    (r"\b(carrera|cross|trail|maraton|torneo|campeonato|cxm)\b", "deporte"),
    (r"\b(taller(es)?|curso|charla|conferencia|presentacion del libro)\b", "talleres"),
    (r"\b(tradicional(es)?|tradicion|costumbres|oficios|folclor|folklor)", "tradiciones"),
    (r"\b(perros?|mascotas?|pet ?friendly|dog ?friendly)\b", "con-perro"),
    (r"\b(infantil(es)?|ninos|familias?|familiar)\b", "con-ninos"),
    (r"\b(gratis|gratuit[oa]s?|entrada libre)\b", "gratis"),
]
TEXTO = [(re.compile(r), e) for r, e in TEXTO]


def texto_de(x):
    return norm(" ".join(str(x.get(k) or "") for k in ("nombre", "titulo", "tipo", "descripcion", "texto", "consejo")))


def reglas(x, tipo_ficha):
    e = set(POR_TIPO.get(x.get("tipo"), []))
    cat = x.get("categoria")
    if x.get("copas"):  # lo decide scripts/copas.py: muchos amenity=pub de OpenStreetMap son bares de tapas
        e.add("copas")
    if cat == "productor":
        e.add("productores")
    if cat == "comer" and not e & {"comer", "tapas", "cafe", "copas"}:
        e.add("comer")
    for c in (x.get("cocina") or "").split(";"):
        e.update(COCINA.get(c.strip(), []))
    # cuchareo: solo restaurantes de cocina de aquí (regional/tradicional) o mesones y ventas
    cocinas = set(c.strip() for c in (x.get("cocina") or "").split(";"))
    if x.get("tipo") == "Restaurante" and (cocinas & {"regional", "traditional", "local"}
                                           or re.match(r"(meson|venta)\b", norm(x.get("nombre")))):
        e.add("cuchareo")
    if x.get("terraza"):
        e.add("terraza")
    if x.get("perros") in ("si", "atado") or (x.get("tipo") in AIRE_LIBRE_PERRO and x.get("perros") != "no"):
        e.add("con-perro")
    if x.get("de_pago") is False:
        e.add("gratis")
    if x.get("pais") == "PT":
        e.add("portugal")
    if tipo_ficha == "destino":
        e.add("escapada")
        if x.get("pais") == "PT":
            e.add("portugal")
    t = texto_de(x)
    for r, et in TEXTO:
        if r.search(t):
            e.add(et)
    if x.get("perros") == "no":
        e.discard("con-perro")
    if tipo_ficha == "evento" and e & {"teatro", "talleres", "museos", "arte"}:
        e.add("lluvia")
    if cat in ("comer", "productor", "copas"):  # «Bar La Fuente» o «Mesón La Ermita» no son una fuente ni una ermita
        e -= {"agua", "bano", "castillos", "iglesias", "museos", "miradores", "cuevas", "minas", "arqueologia",
              "rutas", "bici", "picnic", "patrimonio", "fotografia", "atardecer"}
    if tipo_ficha == "sitio":  # un bar llamado «La Feria» no es una feria
        e -= {"ferias", "fiestas", "deporte", "carnaval", "romerias", "navidad", "semana-santa", "talleres"}
    return e


# ---------- 2. Gemini (opcional) ----------

def modelos():
    if not GEMINI_KEY:
        return []
    try:
        d = json.loads(pedir("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=" + GEMINI_KEY, timeout=30))
        lite, flash = [], []
        for m in d.get("models", []):
            v = re.fullmatch(r"models/gemini-(\d+(?:\.\d+)?)-flash(-lite)?", m.get("name", ""))
            if v and "generateContent" in m.get("supportedGenerationMethods", []):
                (lite if v.group(2) else flash).append((float(v.group(1)), m["name"].split("/")[1]))
        return [n for _, n in sorted(lite, reverse=True)] + [n for _, n in sorted(flash, reverse=True)] + ["gemini-flash-lite-latest"]
    except Exception as e:  # noqa: BLE001
        print("Aviso: no pude listar los modelos de Gemini:", str(e)[:200], file=sys.stderr)
        return ["gemini-flash-lite-latest", "gemini-flash-latest"]


def llamar(cuerpo, lista_modelos, estado):
    datos = json.dumps(cuerpo)
    while estado["i"] < len(lista_modelos):
        modelo = lista_modelos[estado["i"]]
        for intento in range(3):
            espera = PAUSA - (time.time() - estado["ultima"])
            if espera > 0:
                time.sleep(espera)
            estado["ultima"] = time.time()
            try:
                r = pedir(f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent?key={GEMINI_KEY}",
                          datos=datos, cabeceras={"Content-Type": "application/json"}, timeout=120)
                return json.loads(r)["candidates"][0]["content"]["parts"][0]["text"]
            except Exception as e:  # noqa: BLE001
                codigo, msg = getattr(e, "code", None), str(e)[:300]
                if codigo == 429 and intento < 2 and "PerDay" not in msg:
                    time.sleep(30)
                    continue
                if codigo in (500, 502, 503, 504, None) and intento == 0:
                    time.sleep(15)
                    continue
                print(f"Aviso Gemini {modelo}: {codigo} {msg}", file=sys.stderr)
                break
        estado["i"] += 1
    raise RuntimeError("ningún modelo de Gemini disponible")


def resumen_ficha(x, tipo_ficha):
    partes = [x.get("nombre") or x.get("titulo"), x.get("tipo") or ("evento" if tipo_ficha == "evento" else ""),
              x.get("localidad") or x.get("municipio") or "", (x.get("cocina") or "").replace(";", ", "),
              (x.get("descripcion") or x.get("texto") or "")[:300]]
    return " | ".join(str(p) for p in partes if p)


def huella(x, tipo_ficha):
    return hashlib.sha1(resumen_ficha(x, tipo_ficha).encode("utf-8")).hexdigest()[:12]


def con_gemini(fichas, voc, llamar_ia=True):
    """fichas: lista de (id, ficha, tipo_ficha). Devuelve {id: set(etiquetas)} usando la caché."""
    cache = leer_json("cache_etiquetas.json", {}) or {}
    salida, pendientes = {}, []
    for fid, x, tf in fichas:
        h = huella(x, tf)
        c = cache.get(fid)
        if c and c.get("h") == h:
            salida[fid] = set(c.get("e", [])) & set(voc)
        else:
            pendientes.append((fid, x, tf, h))
    print(f"Etiquetas Gemini: {len(salida)} de la caché, {len(pendientes)} pendientes")
    lista_modelos = modelos() if (GEMINI_KEY and pendientes and llamar_ia) else []
    if not lista_modelos:
        return salida, cache
    estado = {"i": 0, "ultima": 0.0}
    lista_voc = "\n".join(f"- {k}: {v['nombre']} ({', '.join(v['sinonimos'][:6])})" for k, v in voc.items())
    llamadas = 0
    for i in range(0, len(pendientes), POR_LLAMADA):
        if llamadas >= MAX_LLAMADAS:
            print(f"Parado tras {llamadas} llamadas; el resto, el próximo jueves.")
            break
        lote = pendientes[i:i + POR_LLAMADA]
        fichas_txt = "\n".join(f"{fid} :: {resumen_ficha(x, tf)}" for fid, x, tf, _ in lote)
        instruccion = (
            "Eres el buscador de una app de planes en la Sierra de Aracena (Huelva) y el Alentejo. "
            "Para cada ficha, elige palabras clave SOLO de esta lista (usa el id):\n" + lista_voc +
            "\n\nReglas: pon una palabra solo si el texto de la ficha lo dice o si sabes con seguridad que ese sitio "
            "concreto lo ofrece (por ejemplo, una cueva turística conocida con visitas guiadas). Si dudas, no la pongas. "
            "No adivines por el tipo de sitio en general. Máximo 6 por ficha; puede ser ninguna.\n"
            "Responde solo con JSON: un objeto {id_ficha: [ids de palabras]}.\n\nFichas:\n" + fichas_txt
        )
        try:
            txt = llamar({"contents": [{"parts": [{"text": instruccion}]}],
                          "generationConfig": {"responseMimeType": "application/json", "temperature": 0}}, lista_modelos, estado)
            llamadas += 1
            resp = json.loads(txt)
        except Exception as e:  # noqa: BLE001
            print("Aviso: Gemini no ha podido etiquetar:", str(e)[:200], file=sys.stderr)
            break
        for fid, x, tf, h in lote:
            et = set(e for e in (resp.get(fid) or []) if e in voc) if isinstance(resp, dict) else set()
            cache[fid] = {"h": h, "e": sorted(et)}
            salida[fid] = et
    return salida, cache


# ---------- todo junto ----------

def main():
    usar_gemini = "--sin-gemini" not in sys.argv
    voc = vocabulario()
    archivos = {
        "siempre.json": [("planes", "sitio")],
        "escapadas.json": [("lugares", "sitio")],
        "eventos.json": [("eventos", "evento"), ("especiales", "evento"), ("anuales", "evento")],
        "manual.json": [("planes", "sitio"), ("eventos", "evento")],
        "destinos.json": [("destinos", "destino")],
        "temporada.json": [("temporada", "temporada")],
    }
    datos = {a: leer_json(a, {}) or {} for a in archivos}
    fichas = []
    for a, listas in archivos.items():
        for clave, tf in listas:
            for x in datos[a].get(clave, []) or []:
                fid = x.get("id") or (x.get("titulo") or x.get("nombre") or "") + "|" + str(x.get("inicio") or "")
                fichas.append((fid, x, tf))

    # Gemini solo para lo que viene de fuera; temporada y destinos los reviso yo a mano.
    # Con --sin-gemini se usa solo lo guardado en la caché, sin llamar a Gemini.
    ia, cache = con_gemini([f for f in fichas if f[2] in ("sitio", "evento")], voc, llamar_ia=usar_gemini)

    extra = (leer_json("etiquetas_extra.json", {}) or {}).get("por_id", {})
    cuenta = {}
    for fid, x, tf in fichas:
        de_ia = ia.get(fid, set())
        if tf == "sitio" and not x.get("copas"):  # «Copas» en un sitio solo la ponen copas.py o Eco
            de_ia = de_ia - {"copas"}
        de_ia = de_ia - {"grupo"}  # «En grupo» solo la lleva su sección (datos/grupos.json) o la pone Eco
        e = reglas(x, tf) | de_ia | set(x.get("etiquetas_manual") or [])
        corr = extra.get(fid) or {}
        e = (e | set(corr.get("poner", []))) - set(corr.get("quitar", []))
        e &= set(voc)
        x["etiquetas"] = sorted(e)
        for k in e:
            cuenta[k] = cuenta.get(k, 0) + 1
    for a in archivos:
        if datos[a]:
            guardar_json(a, datos[a])
    if cache is not None:
        vivos = {fid for fid, _, _ in fichas}
        guardar_json("cache_etiquetas.json", {k: v for k, v in cache.items() if k in vivos})
    print("Fichas con etiquetas:", sum(1 for _, x, _ in fichas if x["etiquetas"]), "de", len(fichas))
    print("Por palabra:", ", ".join(f"{k} {v}" for k, v in sorted(cuenta.items(), key=lambda kv: -kv[1])))
    sin_uso = [k for k in voc if k not in cuenta]
    if sin_uso:
        print("Palabras sin ninguna ficha todavía:", ", ".join(sin_uso))


if __name__ == "__main__":
    main()
