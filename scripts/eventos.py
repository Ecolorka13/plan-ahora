"""Capa "Eventos": recoge eventos con fecha de agendas oficiales.

Formatos: iCal, WordPress The Events Calendar, schema.org (JSON-LD) y, si existe la
variable GEMINI_API_KEY, Gemini (gratis) para páginas de agenda desordenadas.
Nunca se consulta Instagram ni Facebook.

Genera datos/eventos.json y datos/informe_eventos.json (qué fuente funcionó y cuál no).
"""
import hashlib
import html
import json
import math
import os
import re
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urljoin, urlparse

from comun import CASA, RADIO_KM, guardar_json, hoy, km, leer_json, pedir

try:
    from zoneinfo import ZoneInfo
    MADRID = ZoneInfo("Europe/Madrid")
except Exception:  # noqa: BLE001
    MADRID = timezone(timedelta(hours=1))

RAIZ_SCRIPTS = os.path.dirname(os.path.abspath(__file__))
DIAS_VISTA = 90
PROHIBIDOS = ("instagram.com", "facebook.com", "fb.com", "fb.me")
GEMINI_KEY = os.environ.get("GEMINI_API_KEY", "").strip()


def modelos_candidatos():
    """Google retira y cambia modelos cada pocos meses, y el cupo gratis varía de uno a otro: se pregunta
    a la API qué modelos hay y se prueban en orden (Flash estable más nuevo, luego los anteriores, luego
    Flash-Lite). Si uno da 404 o se queda sin cupo (429), se pasa al siguiente. GEMINI_MODEL va primero."""
    forzado = [m.strip() for m in os.environ.get("GEMINI_MODEL", "").split(",") if m.strip()]
    if not GEMINI_KEY:
        return forzado
    flash, lite = [], []
    try:
        datos = json.loads(pedir("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&key="
                                 + GEMINI_KEY, timeout=30))
        for m in datos.get("models", []):
            v = re.fullmatch(r"models/gemini-(\d+(?:\.\d+)?)-flash(-lite)?", m.get("name", ""))
            if v and "generateContent" in m.get("supportedGenerationMethods", []):
                (lite if v.group(2) else flash).append((float(v.group(1)), m["name"].split("/", 1)[1]))
    except Exception as e:  # noqa: BLE001
        print("Aviso: no pude listar los modelos de Gemini:", error_corto(e), file=sys.stderr)
    orden = forzado + [n for _, n in sorted(flash, reverse=True)] + ["gemini-flash-latest"]
    orden += [n for _, n in sorted(lite, reverse=True)] + ["gemini-flash-lite-latest"]
    return list(dict.fromkeys(orden))


def error_corto(e):
    """Texto breve de un error, con el mensaje de Google si lo hay."""
    txt = str(e)
    if hasattr(e, "read"):
        try:
            cuerpo = e.read().decode("utf-8", "replace")
            txt += " · " + (json.loads(cuerpo).get("error", {}).get("message") or cuerpo)
        except Exception:  # noqa: BLE001
            pass
    return re.sub(r"\s+", " ", txt)[:300]


MODELOS = modelos_candidatos()
print("Modelos de Gemini a probar:", ", ".join(MODELOS[:6]) if GEMINI_KEY else "(sin clave)")

HOY = date.fromisoformat(hoy())
LIMITE = HOY + timedelta(days=DIAS_VISTA)


# ---------- utilidades ----------

def sin_acentos(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def limpiar(txt, maximo=300):
    if not txt:
        return ""
    txt = re.sub(r"<[^>]+>", " ", str(txt))
    txt = html.unescape(txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:maximo] + ("…" if len(txt) > maximo else "")


def permitido(url):
    return not any(p in (urlparse(url).netloc or "").lower() for p in PROHIBIDOS)


def a_local(dt):
    """datetime -> texto ISO en hora de Madrid (sin zona)."""
    if dt.tzinfo is not None:
        dt = dt.astimezone(MADRID)
    return dt.strftime("%Y-%m-%dT%H:%M")


def parse_fecha(valor):
    """Interpreta fechas ISO / schema.org. Devuelve (texto_iso, todo_el_dia) o (None, None)."""
    if not valor:
        return None, None
    v = str(valor).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
        return v, True
    v2 = v.replace("Z", "+00:00")
    if re.fullmatch(r".*[+-]\d{4}$", v2):
        v2 = v2[:-2] + ":" + v2[-2:]
    try:
        dt = datetime.fromisoformat(v2)
        return a_local(dt), False
    except ValueError:
        pass
    m = re.match(r"(\d{4}-\d{2}-\d{2})", v)
    return (m.group(1), True) if m else (None, None)


def ajustar_recurrente(ini, fin):
    """Algunas agendas publican eventos anuales con el inicio de la primera edición y el fin de la
    última (p. ej. 2025-12-04 → 2026-12-05). Si al llevar el día de inicio al año del fin cae antes
    del fin, esa es la edición actual."""
    if not ini or not fin:
        return ini
    try:
        a, b = date.fromisoformat(ini[:10]), date.fromisoformat(fin[:10])
        if (b - a).days > 60:
            nuevo = a.replace(year=b.year)
            if nuevo > b:
                nuevo = a.replace(year=b.year - 1)
            if a < nuevo <= b and (b - nuevo).days <= 60:
                return nuevo.isoformat() + ini[10:]
    except ValueError:
        pass
    return ini


# ---------- iCal ----------

def parse_ical(texto):
    texto = re.sub(r"\r?\n[ \t]", "", texto)  # desplegar líneas
    eventos = []
    for bloque in re.findall(r"BEGIN:VEVENT(.*?)END:VEVENT", texto, re.S):
        campos = {}
        for linea in bloque.strip().splitlines():
            if ":" not in linea:
                continue
            izq, valor = linea.split(":", 1)
            nombre, *params = izq.split(";")
            campos[nombre.upper()] = (valor, params)

        def fecha(clave):
            if clave not in campos:
                return None, None
            valor, params = campos[clave]
            valor = valor.strip()
            if re.fullmatch(r"\d{8}", valor):
                return f"{valor[:4]}-{valor[4:6]}-{valor[6:]}", True
            m = re.fullmatch(r"(\d{8})T(\d{6})(Z?)", valor)
            if not m:
                return None, None
            dt = datetime.strptime(m.group(1) + m.group(2), "%Y%m%d%H%M%S")
            if m.group(3):
                dt = dt.replace(tzinfo=timezone.utc)
            else:
                tz = next((p.split("=", 1)[1] for p in params if p.upper().startswith("TZID=")), None)
                try:
                    dt = dt.replace(tzinfo=ZoneInfo(tz)) if tz else dt
                except Exception:  # noqa: BLE001
                    pass
            return a_local(dt), False

        def txt(clave):
            v = campos.get(clave, ("", []))[0]
            return v.replace("\\n", " ").replace("\\,", ",").replace("\\;", ";")

        ini, todo = fecha("DTSTART")
        fin, _ = fecha("DTEND")
        if todo and fin:  # en iCal el DTEND de días completos es exclusivo
            fin = (date.fromisoformat(fin) - timedelta(days=1)).isoformat()
        geo = None
        if "GEO" in campos:
            try:
                la, lo = campos["GEO"][0].split(";")
                geo = (float(la), float(lo))
            except ValueError:
                pass
        eventos.append({
            "titulo": limpiar(txt("SUMMARY"), 140), "inicio": ini, "fin": fin, "todo_el_dia": bool(todo),
            "lugar": limpiar(txt("LOCATION"), 140), "descripcion": limpiar(txt("DESCRIPTION")),
            "url": txt("URL").strip(), "geo": geo,
        })
    return eventos


# ---------- schema.org JSON-LD ----------

def nodos_jsonld(obj):
    if isinstance(obj, list):
        for x in obj:
            yield from nodos_jsonld(x)
    elif isinstance(obj, dict):
        yield obj
        for clave in ("@graph", "itemListElement", "item", "subEvent", "event", "events"):
            if clave in obj:
                yield from nodos_jsonld(obj[clave])


def es_evento(n):
    t = n.get("@type", "")
    t = " ".join(t) if isinstance(t, list) else str(t)
    return "Event" in t or t in ("Festival", "TheaterEvent", "MusicEvent")


def parse_jsonld(texto, base):
    eventos = []
    for bloque in re.findall(r'<script[^>]+application/ld\+json[^>]*>(.*?)</script>', texto, re.S | re.I):
        try:
            datos = json.loads(html.unescape(bloque.strip()))
        except json.JSONDecodeError:
            continue
        for n in nodos_jsonld(datos):
            if not es_evento(n):
                continue
            ini, todo = parse_fecha(n.get("startDate"))
            fin, _ = parse_fecha(n.get("endDate"))
            ini = ajustar_recurrente(ini, fin)
            loc = n.get("location") or {}
            if isinstance(loc, list):
                loc = loc[0] if loc else {}
            lugar, geo = "", None
            if isinstance(loc, dict):
                dire = loc.get("address")
                if isinstance(dire, dict):
                    dire = " ".join(str(dire.get(k, "")) for k in ("streetAddress", "addressLocality"))
                lugar = " · ".join(x for x in (loc.get("name"), dire) if x)
                g = loc.get("geo") or {}
                try:
                    geo = (float(g["latitude"]), float(g["longitude"]))
                except (KeyError, TypeError, ValueError):
                    geo = None
            elif isinstance(loc, str):
                lugar = loc
            url = n.get("url") or base
            if isinstance(url, dict):
                url = url.get("@id", base)
            eventos.append({
                "titulo": limpiar(n.get("name"), 140), "inicio": ini, "fin": fin, "todo_el_dia": bool(todo),
                "lugar": limpiar(lugar, 140), "descripcion": limpiar(n.get("description")),
                "url": urljoin(base, str(url)), "geo": geo,
            })
    return eventos


# ---------- listados de las webs de la Diputación de Huelva y sus ayuntamientos (OpenCms) ----------

PATRON_OPENCMS = re.compile(
    r'<time[^>]*datetime="(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})[^"]*"[^>]*>(?:(?!<time).){0,1500}?'
    r'class="title-element[^"]*"[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>(.{0,900})',
    re.S | re.I)


def parse_opencms(texto, base):
    eventos = []
    for dia, hora, href, titulo, resto in PATRON_OPENCMS.findall(texto):
        if not re.search(r"evento|agenda|actividad", href, re.I):
            continue  # en la misma página hay listados de noticias: se ignoran
        falsa_hora = 'datetime="1970' in resto.split("title-element", 1)[0] or hora in ("00:00", "14:00")
        resto = resto.split("title-element", 1)[0]
        lugares = [limpiar(x, 80) for x in re.findall(r'municipio-element[^>]*>(?:\s*<span[^>]*></span>)?\s*(?:<span[^>]*>)?([^<]+)', resto)]
        eventos.append({
            "titulo": limpiar(titulo, 140),
            "inicio": dia if falsa_hora else f"{dia}T{hora}", "fin": None, "todo_el_dia": falsa_hora,
            "lugar": " · ".join(x for x in lugares if x), "descripcion": "",
            "url": urljoin(base, html.unescape(href)), "geo": None,
        })
    return eventos


# ---------- WordPress The Events Calendar ----------

def parse_tribe(texto, base):
    datos = json.loads(texto)
    eventos = []
    for e in datos.get("events", []):
        v = e.get("venue") or {}
        if isinstance(v, list):
            v = v[0] if v else {}
        geo = None
        try:
            geo = (float(v["geo_lat"]), float(v["geo_lng"]))
        except (KeyError, TypeError, ValueError):
            pass
        todo = bool(e.get("all_day"))
        ini = (e.get("start_date") or "").replace(" ", "T")[:16]
        fin = (e.get("end_date") or "").replace(" ", "T")[:16]
        if todo:
            ini, fin = ini[:10], fin[:10]
        eventos.append({
            "titulo": limpiar(e.get("title"), 140), "inicio": ini or None, "fin": fin or None, "todo_el_dia": todo,
            "lugar": limpiar(" · ".join(x for x in (v.get("venue"), v.get("city")) if x), 140),
            "descripcion": limpiar(e.get("excerpt") or e.get("description")),
            "url": e.get("url") or base, "geo": geo,
        })
    return eventos


# ---------- Gemini (opcional) ----------

import threading

ULTIMA_GEMINI = [0.0]
CANDADO_GEMINI = threading.Lock()
DIAS_BUSQUEDA = 11  # de jueves a domingo de la semana siguiente
PAUSA_GEMINI = 7  # segundos entre llamadas, para no pasar del límite gratuito por minuto
# modelo que está funcionando para cada tipo de llamada (con búsqueda de Google o sin ella)
MODELO_OK = {True: 0, False: 0}
USADOS = {}  # modelo -> nº de llamadas correctas, para el informe


def post_gemini(cuerpo, buscar, timeout=120):
    """Llama a Gemini probando los modelos en orden. Devuelve el JSON de la respuesta."""
    if not GEMINI_KEY or not MODELOS:
        raise RuntimeError("falta GEMINI_API_KEY")
    datos = json.dumps(cuerpo)
    ultimo = None
    with CANDADO_GEMINI:
        while MODELO_OK[buscar] < len(MODELOS):
            modelo = MODELOS[MODELO_OK[buscar]]
            for intento in range(3):
                espera = PAUSA_GEMINI - (time.time() - ULTIMA_GEMINI[0])
                if espera > 0:
                    time.sleep(espera)
                ULTIMA_GEMINI[0] = time.time()
                try:
                    r = pedir(f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent"
                              f"?key={GEMINI_KEY}", datos=datos, cabeceras={"Content-Type": "application/json"},
                              timeout=timeout)
                    USADOS[modelo] = USADOS.get(modelo, 0) + 1
                    return json.loads(r)
                except Exception as e:  # noqa: BLE001
                    codigo = getattr(e, "code", None)
                    ultimo = f"{modelo}: {error_corto(e)}"
                    if codigo in (500, 502, 503, 504) or codigo is None:
                        if intento == 0:  # Google saturado o red: un reintento y, si sigue, otro modelo
                            time.sleep(15)
                            continue
                        break
                    if codigo == 429:
                        # límite por minuto: esperar lo que pide Google; límite diario: cambiar de modelo
                        m = re.search(r"retry in ([\d.]+)s", ultimo) or re.search(r'"retryDelay": "(\d+)s', ultimo)
                        if intento < 2 and "PerDay" not in ultimo and "limit: 0" not in ultimo and m and float(m.group(1)) <= 70:
                            time.sleep(float(m.group(1)) + 2)
                            continue
                    break  # 404, 400, 403, cupo diario agotado...: siguiente modelo
            print(f"Aviso Gemini ({'con' if buscar else 'sin'} búsqueda): {ultimo}", file=sys.stderr)
            MODELO_OK[buscar] += 1
    if buscar and (not ultimo or "quota" in ultimo):
        raise RuntimeError("la búsqueda de Google con Gemini no está incluida en el plan gratis de esta clave")
    raise RuntimeError(ultimo or "ningún modelo de Gemini disponible")


def gemini(texto_pagina, url):
    if not GEMINI_KEY:
        return []
    instruccion = (
        f"Hoy es {HOY.isoformat()}. Del siguiente texto de una web oficial ({url}), extrae SOLO eventos "
        "con fecha concreta (conciertos, fiestas, ferias, rutas guiadas, teatro, mercados, etc.) que ocurran "
        f"entre {HOY.isoformat()} y {LIMITE.isoformat()}. No inventes nada: si no hay fecha clara, no lo incluyas. "
        "Responde solo con JSON: una lista de objetos con las claves titulo, inicio (YYYY-MM-DD o "
        "YYYY-MM-DDTHH:MM), fin (igual o null), lugar, municipio, descripcion (una frase), url (o null).\n\n"
        + texto_pagina[:30000]
    )
    respuesta = post_gemini({
        "contents": [{"parts": [{"text": instruccion}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0},
    }, buscar=False, timeout=90)
    salida = respuesta["candidates"][0]["content"]["parts"][0]["text"]
    lista = json.loads(salida)
    if isinstance(lista, dict):
        lista = lista.get("eventos") or lista.get("events") or []
    eventos = []
    for e in lista:
        ini, todo = parse_fecha(e.get("inicio"))
        fin, _ = parse_fecha(e.get("fin"))
        eventos.append({
            "titulo": limpiar(e.get("titulo"), 140), "inicio": ini, "fin": fin, "todo_el_dia": bool(todo),
            "lugar": limpiar(" · ".join(dict.fromkeys(x for x in (e.get("lugar"), e.get("municipio")) if x)), 140),
            "descripcion": limpiar(e.get("descripcion")), "url": urljoin(url, e.get("url") or url), "geo": None,
            "via_gemini": True,
        })
    return eventos


def llamar_gemini(instruccion, buscar=False):
    """Llama a Gemini (capa gratuita). Con buscar=True usa la búsqueda de Google y devuelve también
    las páginas que ha consultado. Devuelve (texto, [(url, titulo), ...])."""
    cuerpo = {"contents": [{"parts": [{"text": instruccion}]}], "generationConfig": {"temperature": 0}}
    if buscar:
        cuerpo["tools"] = [{"google_search": {}}]
    else:
        cuerpo["generationConfig"]["responseMimeType"] = "application/json"
    cand = post_gemini(cuerpo, buscar)["candidates"][0]
    texto = "".join(p.get("text", "") for p in cand.get("content", {}).get("parts", []))
    paginas = [(c["web"].get("uri", ""), c["web"].get("title", ""))
               for c in (cand.get("groundingMetadata") or {}).get("groundingChunks", []) if c.get("web")]
    return texto, paginas


def prueba_gemini():
    """Prueba rápida: una pregunta a cada modelo, con y sin búsqueda de Google, sin guardar nada."""
    global MODELOS
    if not GEMINI_KEY:
        print("Falta el secreto GEMINI_API_KEY")
        return 1
    todos, bien = MODELOS, 0
    pregunta = (f"Hoy es {HOY.isoformat()}. Busca en Internet un evento con fecha en Aracena (Huelva) "
                f"entre {HOY.isoformat()} y {(HOY + timedelta(days=30)).isoformat()}. " + INSTRUCCION_EVENTOS)
    for m in todos:
        MODELOS = [m]
        for buscar in (False, True):
            MODELO_OK[buscar] = 0
            try:
                if buscar:
                    texto, paginas = llamar_gemini(pregunta, buscar=True)
                    print(f"OK  {m} con búsqueda: {len(json_de_texto(texto))} eventos, {len(paginas)} páginas")
                else:
                    llamar_gemini('Responde solo con JSON: {"ok": true}')
                    print(f"OK  {m} sin búsqueda")
                bien += 1
            except Exception as e:  # noqa: BLE001
                print(f"MAL {m} {'con' if buscar else 'sin'} búsqueda: {str(e)[len(m) + 2:][:200]}")
    MODELOS = todos
    return 0 if bien else 1


def json_de_texto(texto):
    m = re.search(r"```(?:json)?\s*(.*?)```", texto, re.S)
    bruto = m.group(1) if m else texto[texto.find("["): texto.rfind("]") + 1]
    try:
        datos = json.loads(bruto)
    except json.JSONDecodeError:
        return []
    if isinstance(datos, dict):
        datos = datos.get("eventos") or datos.get("events") or []
    return [d for d in datos if isinstance(d, dict)]


def a_evento(e, url_defecto, extra=None):
    ini, todo = parse_fecha(e.get("inicio"))
    fin, _ = parse_fecha(e.get("fin"))
    url = e.get("url") or url_defecto
    if not url or not permitido(url):
        url = url_defecto
    ev = {
        "titulo": limpiar(e.get("titulo"), 140), "inicio": ini, "fin": fin, "todo_el_dia": bool(todo),
        "lugar": limpiar(" · ".join(dict.fromkeys(x for x in (e.get("lugar"), e.get("municipio")) if x)), 140),
        "descripcion": limpiar(e.get("descripcion")), "url": url, "geo": None, "via_gemini": True,
    }
    ev.update(extra or {})
    return ev


INSTRUCCION_EVENTOS = (
    "Solo eventos reales con fecha concreta (fiestas populares, ferias, mercados, conciertos, teatro, cine, "
    "rutas guiadas, jornadas gastronómicas, belenes, carreras, exposiciones...). No inventes nada: si no estás "
    "seguro de la fecha o de que se celebre, no lo incluyas. Responde SOLO con un bloque ```json con una lista "
    "de objetos con las claves: titulo, inicio (YYYY-MM-DD o YYYY-MM-DDTHH:MM), fin (igual o null), lugar, "
    "municipio, descripcion (una frase), url (la página donde se anuncia, o null)."
)


# Pueblos portugueses dentro de los 50 km (OpenStreetMap no dice el país en los nodos de lugar)
PORTUGAL = {"barrancos", "safara", "santo aleixo da restauracao", "sobral da adica", "vila verde de ficalho",
            "minas de aparis", "vale de vargo", "a-do-pinto", "amareleja", "pias", "serpa", "moura"}
TAM_GRUPO = 10


def es_portugal(nombre):
    n = sin_acentos(nombre)
    return n in PORTUGAL or bool(re.search(r"\baldeia\b", n))


def grupos_de_pueblos(municipios):
    """TODOS los pueblos a 50 km (OpenStreetMap), en grupos vecinos de ~10. Las aldeas pequeñas
    van con su pueblo más cercano. Portugal va aparte, para preguntar en portugués."""
    principales = [m for m in municipios if m.get("tipo") in ("town", "village")]
    if not principales:
        return [], []
    aldeas = {m["nombre"]: [] for m in principales}
    for m in municipios:
        if m in principales:
            continue
        cerca = min(principales, key=lambda p: km((p["lat"], p["lon"]), (m["lat"], m["lon"])))
        aldeas[cerca["nombre"]].append(m["nombre"])

    def rumbo(m):  # ángulo desde la casa, para que cada grupo sean pueblos vecinos
        return math.atan2(m["lat"] - CASA[0], m["lon"] - CASA[1])

    def etiqueta(m):
        a = aldeas[m["nombre"]]
        return m["nombre"] + (f" (y sus aldeas: {', '.join(a[:8])})" if a else "")

    es = sorted((m for m in principales if not es_portugal(m["nombre"])), key=rumbo)
    pt = [m for m in principales if es_portugal(m["nombre"])]
    grupos_es = [[etiqueta(m) for m in es[i:i + TAM_GRUPO]] for i in range(0, len(es), TAM_GRUPO)]
    grupos_pt = [[etiqueta(m) for m in pt[i:i + TAM_GRUPO]] for i in range(0, len(pt), TAM_GRUPO)]
    return grupos_es, grupos_pt


def preguntar_grupo(pregunta, nota, nombre_grupo, eventos, extra=None):
    try:
        texto, paginas = llamar_gemini(pregunta, buscar=True)
        lista = json_de_texto(texto)
        # la fuente es la página que indique el propio evento o, si no, la primera que consultó Google
        defecto = paginas[0][0] if paginas else None
        titulo_fuente = ", ".join(sorted({t for _, t in paginas if t})[:3])
        for e in lista:
            d = {"fuente_web": e.get("url") or defecto, "fuente_detalle": titulo_fuente}
            d.update(extra(e) if extra else {})
            eventos.append(a_evento(e, defecto, d))
        nota["intentos"].append({"url": nombre_grupo, "ok": True, "eventos": len(lista),
                                 "paginas": [t for _, t in paginas][:8]})
    except Exception as e:  # noqa: BLE001
        nota["intentos"].append({"url": nombre_grupo, "ok": False, "error": str(e)[:160]})


def fuente_busqueda(f, municipios):
    """Pregunta a Gemini, con búsqueda de Google, qué hay en TODOS los pueblos a 50 km (también los
    portugueses) entre hoy y el domingo de la semana que viene. Así aparecen eventos anunciados en
    webs y prensa aunque nacieran en redes sociales."""
    nota = {"nombre": f["nombre"], "intentos": [], "eventos": 0, "metodo": "Gemini + Google"}
    if not GEMINI_KEY:
        nota["intentos"].append({"url": "-", "ok": False, "error": "falta GEMINI_API_KEY"})
        return nota, []
    hasta = HOY + timedelta(days=DIAS_BUSQUEDA)
    grupos_es, grupos_pt = grupos_de_pueblos(municipios)
    eventos = []
    for grupo in grupos_es:
        pregunta = (
            f"Hoy es {HOY.isoformat()}. Busca en Internet qué eventos hay entre el {HOY.isoformat()} y el "
            f"{hasta.isoformat()} en estos pueblos de la Sierra de Huelva y alrededores (provincias de Huelva, "
            f"Sevilla y Badajoz, España): {'; '.join(grupo)}. Mira webs de ayuntamientos, turismo, Diputación, "
            "prensa local y agendas culturales. " + INSTRUCCION_EVENTOS)
        preguntar_grupo(pregunta, nota, "grupo: " + "; ".join(grupo), eventos)
    for grupo in grupos_pt:
        pregunta = (
            f"Hoje é {HOY.isoformat()}. Pesquisa na Internet que eventos há entre {HOY.isoformat()} e "
            f"{hasta.isoformat()} nestas localidades do Alentejo (Portugal), junto à fronteira: {'; '.join(grupo)}. "
            "Procura nos sites das câmaras municipais e juntas de freguesia, turismo do Alentejo, imprensa "
            "regional e agendas culturais (festas, feiras, mercados, concertos, touradas, festivais...). "
            "Escreve o titulo e a descricao em espanhol. " + INSTRUCCION_EVENTOS)
        preguntar_grupo(pregunta, nota, "Portugal: " + "; ".join(grupo), eventos)
    nota["eventos"] = len(eventos)
    return nota, eventos


DIAS_ESPECIALES = 18  # hasta el domingo de dentro de dos semanas, para poder organizarse


def fuente_especiales():
    """'Merece el viaje': 1-3 eventos de verdad excepcionales a menos de ~100 km (Portugal incluido)."""
    nota = {"nombre": "Merece el viaje", "intentos": [], "eventos": 0, "metodo": "Gemini + Google"}
    if not GEMINI_KEY:
        nota["intentos"].append({"url": "-", "ok": False, "error": "falta GEMINI_API_KEY"})
        return nota, []
    hasta = HOY + timedelta(days=DIAS_ESPECIALES)
    pregunta = (
        f"Hoy es {HOY.isoformat()}. Estoy en Almonaster la Real (Sierra de Aracena, Huelva). Busca en Internet "
        f"si entre el {HOY.isoformat()} y el {hasta.isoformat()} hay algún evento REALMENTE EXCEPCIONAL a menos de "
        "100 km en coche: provincia de Huelva (también la costa), norte de Sevilla, sur de Badajoz y el Alentejo "
        "portugués (Moura, Serpa, Mértola, Beja, Mourão, Barrancos...). Me refiero a lo que merece el viaje: fiestas de "
        "interés turístico, grandes festivales, ferias famosas, recreaciones históricas, fenómenos naturales "
        "(berrea, floración, migraciones), conciertos de primer nivel o eventos únicos que no se repiten. "
        "Como mucho 3, ordenados de más a menos especial. Si no hay nada de verdad especial, devuelve una lista "
        "vacía []. " + INSTRUCCION_EVENTOS.replace(
            "url (la página donde se anuncia, o null).",
            "url (la página donde se anuncia, o null), lat y lon (coordenadas del pueblo), "
            "por_que (una frase de por qué merece el viaje)."))
    eventos = []

    def extra(e):
        try:
            return {"geo": (float(e["lat"]), float(e["lon"])), "por_que": limpiar(e.get("por_que"), 200)}
        except (KeyError, TypeError, ValueError):
            return {"por_que": limpiar(e.get("por_que"), 200)}

    preguntar_grupo(pregunta, nota, "eventos especiales a 100 km", eventos, extra)
    nota["eventos"] = len(eventos)
    return nota, eventos[:3]


def fuente_rss(f, nombres_zona):
    """Prensa local: se leen las noticias recientes que nombran algún pueblo de la zona y Gemini
    extrae los eventos con fecha que anuncian."""
    nota = {"nombre": f["nombre"], "intentos": [], "eventos": 0, "metodo": "RSS + Gemini"}
    try:
        xml = pedir(f["url"], timeout=30)
    except Exception as e:  # noqa: BLE001
        nota["intentos"].append({"url": f["url"], "ok": False, "error": str(e)[:120]})
        return nota, []
    items = re.findall(r"<item\b.*?</item>", xml, re.S | re.I)
    elegidas = []
    for it in items:
        def campo(n):
            m = re.search(rf"<{n}[^>]*>(.*?)</{n}>", it, re.S | re.I)
            return limpiar(re.sub(r"<!\[CDATA\[|\]\]>", "", m.group(1)), 600) if m else ""
        titulo, desc, enlace = campo("title"), campo("description"), campo("link")
        texto = sin_acentos(titulo + " " + desc)
        if any(re.search(r"\b" + re.escape(n) + r"\b", texto) for n in nombres_zona):
            elegidas.append({"titulo": titulo, "resumen": desc[:400], "url": enlace, "fecha": campo("pubDate")})
    nota["intentos"].append({"url": f["url"], "ok": True, "noticias": len(items), "de_la_zona": len(elegidas)})
    if not elegidas or not GEMINI_KEY:
        return nota, []
    pregunta = (f"Hoy es {HOY.isoformat()}. Estas son noticias recientes de la prensa local de Huelva. Extrae los "
                f"eventos que anuncian y que ocurran entre {HOY.isoformat()} y {LIMITE.isoformat()}. Usa como url "
                "la de la noticia. " + INSTRUCCION_EVENTOS.replace("Responde SOLO con un bloque ```json con", "Responde con")
                + "\n\n" + json.dumps(elegidas[:40], ensure_ascii=False))
    try:
        texto, _ = llamar_gemini(pregunta)
        eventos = [a_evento(e, None, {"fuente_web": e.get("url")}) for e in json_de_texto(texto)]
    except Exception as e:  # noqa: BLE001
        nota["intentos"].append({"url": "Gemini", "ok": False, "error": str(e)[:160]})
        return nota, []
    nota["eventos"] = len(eventos)
    return nota, eventos


def texto_visible(htm):
    htm = re.sub(r"<(script|style|noscript|svg)[^>]*>.*?</\1>", " ", htm, flags=re.S | re.I)
    htm = re.sub(r"<(br|p|div|li|h\d|tr)[^>]*>", "\n", htm, flags=re.I)
    return re.sub(r"[ \t]+", " ", html.unescape(re.sub(r"<[^>]+>", " ", htm))).strip()


# ---------- recorrer una fuente ----------

def bases(dominio):
    return [f"https://www.{dominio}", f"https://{dominio}"] if not dominio.startswith("www.") else [f"https://{dominio}"]


def probar_fuente(f):
    nota = {"nombre": f["nombre"], "intentos": [], "eventos": 0, "metodo": None}
    encontrados = []

    def intento(url, como):
        try:
            if not permitido(url):
                raise ValueError("dominio prohibido")
            t = pedir(url, timeout=20)
            ev = como(t, url)
            nota["intentos"].append({"url": url, "ok": True, "eventos": len(ev)})
            return t, ev
        except Exception as e:  # noqa: BLE001
            nota["intentos"].append({"url": url, "ok": False, "error": str(e)[:120]})
            return None, []

    if f["tipo"] == "ical":
        _, ev = intento(f["url"], lambda t, u: parse_ical(t))
        encontrados, nota["metodo"] = ev, "ical"
    elif f["tipo"] == "jsonld":
        _, ev = intento(f["url"], parse_jsonld)
        encontrados, nota["metodo"] = ev, "schema.org"
    else:
        base_ok = None
        for b in bases(f["dominio"]):
            t, _ = intento(b + "/", lambda t, u: [])
            if t is not None:
                base_ok, portada = b, t
                break
        if base_ok is None:
            return nota, []
        # 1) WordPress The Events Calendar
        _, ev = intento(base_ok + f"/wp-json/tribe/events/v1/events?per_page=50&start_date={HOY.isoformat()}", parse_tribe)
        if ev:
            return {**nota, "metodo": "The Events Calendar", "eventos": len(ev)}, [dict(e, fuente_web=base_ok) for e in ev]
        # 2) enlaces iCal visibles en la portada o en la agenda
        paginas = list(f.get("paginas") or [])
        # descubrir en la portada los enlaces a la agenda (cada web los llama distinto)
        host = urlparse(base_ok).netloc
        for href, texto in re.findall(r'<a[^>]+href=["\']([^"\'#]+)["\'][^>]*>(.*?)</a>', portada, re.S | re.I):
            dest = urljoin(base_ok + "/", html.unescape(href))
            if urlparse(dest).netloc != host or re.search(r"\.(pdf|jpe?g|png|docx?)$", dest, re.I):
                continue
            if re.search(r"agenda|evento|actividades|programaci|fiestas|cultura", sin_acentos(href + " " + limpiar(texto, 80))):
                ruta = dest[len(base_ok):] if dest.startswith(base_ok) else None
                if ruta and ruta not in paginas:
                    paginas.append(ruta)
        # primero las páginas que suelen ser la agenda de verdad
        paginas.sort(key=lambda r: 0 if re.search(r"evento-detalle|/agenda/?$|calendario|actividades-y-eventos", r) else 1)
        if not paginas:
            paginas = ["/agenda", "/eventos", "/es/agenda"]
        htmls = [(base_ok + "/", portada)]
        for p in paginas[:len(f.get("paginas") or []) + 5]:
            t, _ = intento(base_ok + p, lambda t, u: [])
            if t:
                htmls.append((base_ok + p, t))
        icals = set()
        for u, t in htmls:
            for m in re.findall(r'href=["\']([^"\']+(?:\.ics|ical=1|outlook-ical=1|format=ical)[^"\']*)', t, re.I):
                icals.add(urljoin(u, html.unescape(m)))
        icals.add(base_ok + "/?post_type=tribe_events&ical=1&eventDisplay=list")
        for u in list(icals)[:4]:
            _, ev = intento(u, lambda t, u: parse_ical(t))
            if ev:
                return {**nota, "metodo": "iCal", "eventos": len(ev)}, [dict(e, fuente_web=u) for e in ev]
        # 3) schema.org
        for u, t in htmls:
            ev = parse_jsonld(t, u)
            if ev:
                encontrados += [dict(e, fuente_web=u) for e in ev]
        if encontrados:
            return {**nota, "metodo": "schema.org", "eventos": len(encontrados)}, encontrados
        # 3b) listados de eventos de la plataforma de la Diputación (OpenCms)
        for u, t in htmls:
            encontrados += [dict(e, fuente_web=u) for e in parse_opencms(t, u)]
        if encontrados:
            return {**nota, "metodo": "listado municipal", "eventos": len(encontrados)}, encontrados
        # 4) Gemini en la página de agenda (si hay clave)
        agendas = [(u, t) for u, t in htmls[1:] if re.search(r"agenda|evento|actividad", texto_visible(t), re.I)]
        if GEMINI_KEY and agendas:
            u, t = agendas[0]
            try:
                ev = gemini(texto_visible(t), u)
                nota["intentos"].append({"url": u, "ok": True, "gemini": len(ev)})
                return {**nota, "metodo": "Gemini", "eventos": len(ev)}, [dict(e, fuente_web=u) for e in ev]
            except Exception as e:  # noqa: BLE001
                nota["intentos"].append({"url": u, "ok": False, "error": "Gemini: " + str(e)[:120]})
        nota["agenda_sin_formato"] = [u for u, _ in agendas]
    nota["eventos"] = len(encontrados)
    return nota, encontrados


# ---------- andalucia.org (Turismo Andaluz, Junta) ----------

def fuente_andalucia(f):
    """Lee el sitemap oficial, descarga solo las fichas de evento nuevas o cambiadas (respetando el
    Crawl-delay de 2 s de su robots.txt) y guarda una caché para no repetir el trabajo cada semana."""
    nota = {"nombre": f["nombre"], "intentos": [], "eventos": 0, "metodo": "schema.org (sitemap)"}
    cache = leer_json("cache_andalucia.json", {}) or {}
    try:
        xml = pedir("https://www.andalucia.org/sitemap.xml", timeout=60)
    except Exception as e:  # noqa: BLE001
        nota["intentos"].append({"url": "sitemap.xml", "ok": False, "error": str(e)[:120]})
        xml = ""
    entradas = re.findall(r"<loc>(https://www\.andalucia\.org/event/[^<]+)</loc>\s*(?:<lastmod>([^<]+)</lastmod>)?", xml)
    if entradas:
        corte = ""  # se leen todas una vez; luego solo las nuevas o cambiadas
        vigentes = {u: (lm or "")[:10] for u, lm in entradas}
        cache = {u: c for u, c in cache.items() if u in vigentes}  # olvidar las que ya no existen
        pendientes = [u for u, lm in vigentes.items()
                      if lm >= corte and (u not in cache or cache[u].get("lastmod") != lm)]
        pendientes.sort(key=lambda u: vigentes[u], reverse=True)
        maximo = int(os.environ.get("MAX_FICHAS_ANDALUCIA", "450"))
        nota["intentos"].append({"url": "sitemap.xml", "ok": True, "fichas": len(entradas),
                                 "pendientes": len(pendientes), "a_descargar": min(len(pendientes), maximo)})
        for u in pendientes[:maximo]:
            time.sleep(2)
            try:
                evs = parse_jsonld(pedir(u, timeout=25), u)
            except Exception as e:  # noqa: BLE001
                nota["intentos"].append({"url": u, "ok": False, "error": str(e)[:80]})
                continue
            e = next((x for x in evs if x.get("geo")), None)
            if e and km(CASA, e["geo"]) <= RADIO_KM + 2:
                cache[u] = {"lastmod": vigentes[u], "e": e}
            else:
                cache[u] = {"lastmod": vigentes[u]}  # lejos o sin datos: no volver a descargar
        guardar_json("cache_andalucia.json", cache)
    lista = [dict(c["e"], fuente_web=u, geo=tuple(c["e"]["geo"])) for u, c in cache.items() if c.get("e")]
    nota["eventos"] = len(lista)
    return nota, lista


# ---------- fiestas y ferias que se repiten cada año ----------

MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
         "septiembre", "octubre", "noviembre", "diciembre"]


def anuales(eventos_con_fecha, por_nombre, nombres):
    """Fiestas y ferias de la zona que están en la agenda oficial de Andalucía Turismo pero cuya
    próxima edición aún no tiene fecha publicada. Se muestran con su fecha habitual (la de la
    última edición publicada), indicando siempre que hay que confirmarla."""
    cache = leer_json("cache_andalucia.json", {}) or {}
    ya = {re.sub(r"[^a-z0-9]", "", sin_acentos(e["titulo"]))[:35] for e in eventos_con_fecha}
    salida, vistos = [], set()
    for u, c in cache.items():
        e = c.get("e")
        if not e or not e.get("inicio") or not e.get("titulo"):
            continue
        clave = re.sub(r"[^a-z0-9]", "", sin_acentos(e["titulo"]))[:35]
        if clave in ya or clave in vistos:
            continue
        try:
            ini = date.fromisoformat(e["inicio"][:10])
            fin = date.fromisoformat((e.get("fin") or e["inicio"])[:10])
        except ValueError:
            continue
        if (fin - ini).days > 45:
            continue  # exposiciones largas, no son fiestas
        if fin >= HOY and ini <= LIMITE:
            continue  # ya sale en la lista con fecha
        # próxima edición estimada: mismo día del año siguiente a la última publicada
        try:
            prox = ini.replace(year=HOY.year)
        except ValueError:
            prox = ini.replace(year=HOY.year, day=28)
        while prox < HOY:
            try:
                prox = prox.replace(year=prox.year + 1)
            except ValueError:  # 29 de febrero
                prox = prox.replace(year=prox.year + 1, day=28)
        if prox > HOY + timedelta(days=400):
            continue
        vistos.add(clave)
        geo = tuple(e["geo"])
        muni = ""
        texto = sin_acentos(" ".join([e.get("lugar", ""), e["titulo"]]))
        for n in nombres:
            if re.search(r"\b" + re.escape(n) + r"\b", texto):
                muni = por_nombre[n][2]
                break
        salida.append({
            "id": "an-" + hashlib.sha1(u.encode()).hexdigest()[:12],
            "titulo": e["titulo"], "municipio": muni, "lugar": e.get("lugar", ""),
            "descripcion": e.get("descripcion", ""),
            "mes": MESES[prox.month - 1], "proxima_aprox": prox.isoformat(),
            "dias": (fin - ini).days + 1,
            "lat": round(geo[0], 5), "lon": round(geo[1], 5), "km_casa": round(km(CASA, geo), 1),
            "url": u, "fuente": "Andalucía Turismo (Junta de Andalucía)", "fuente_url": u,
            "verificado": hoy(),
        })
    salida.sort(key=lambda a: a["proxima_aprox"])
    return salida


# ---------- principal ----------

def main():
    config = json.load(open(os.path.join(RAIZ_SCRIPTS, "fuentes_eventos.json"), encoding="utf-8"))
    municipios = (leer_json("municipios.json", {}) or {}).get("municipios", [])
    por_nombre = {sin_acentos(m["nombre"]): (m["lat"], m["lon"], m["nombre"]) for m in municipios}
    # nombres largos primero para que "Minas de Riotinto" gane a "Riotinto"
    nombres = sorted(por_nombre, key=len, reverse=True)

    zona = [n for n in nombres if len(n) > 4]  # pueblos de la zona, para filtrar la prensa

    def correr(f):
        if f["tipo"] == "andalucia":
            return fuente_andalucia(f)
        if f["tipo"] == "busqueda":
            return fuente_busqueda(f, municipios)
        if f["tipo"] == "rss":
            return fuente_rss(f, zona)
        return probar_fuente(f)

    with ThreadPoolExecutor(max_workers=6) as pool:
        resultados = list(pool.map(correr, config["fuentes"]))

    fecha = hoy()
    eventos, vistos = [], set()
    for f, (nota, lista) in zip(config["fuentes"], resultados):
        for e in lista:
            if not e.get("titulo") or not e.get("inicio"):
                continue
            ini = date.fromisoformat(e["inicio"][:10])
            fin = date.fromisoformat(e["fin"][:10]) if e.get("fin") else ini
            if fin < HOY or ini > LIMITE or (fin - ini).days > 200:
                continue
            geo, muni = e.get("geo"), None
            texto = sin_acentos(" ".join([e.get("lugar", ""), e["titulo"], e.get("descripcion", "")]))
            for n in nombres:
                if re.search(r"\b" + re.escape(n) + r"\b", texto):
                    la, lo, muni = por_nombre[n]
                    geo = geo or (la, lo)
                    break
            if not muni and f.get("municipio"):
                muni = f["municipio"]
                m = por_nombre.get(sin_acentos(muni))
                if m and not geo:
                    geo = (m[0], m[1])
            if not geo:
                continue  # sin lugar reconocible en la zona: no se puede situar a 30/40/50 km
            if km(CASA, geo) > RADIO_KM + 2:
                continue
            clave = (re.sub(r"[^a-z0-9]", "", sin_acentos(e["titulo"]))[:35], e["inicio"][:10])
            if clave in vistos:
                continue
            vistos.add(clave)
            ev = {
                "id": "ev-" + hashlib.sha1(("|".join(clave)).encode()).hexdigest()[:12],
                "titulo": e["titulo"], "inicio": e["inicio"], "fin": e.get("fin"),
                "todo_el_dia": e.get("todo_el_dia", False),
                "lugar": e.get("lugar") or "", "municipio": muni or "",
                "descripcion": e.get("descripcion") or "", "url": e.get("url") if e.get("url") and permitido(e["url"]) else e.get("fuente_web"),
                "fuente": (f["nombre"] + (" · " + e["fuente_detalle"] if e.get("fuente_detalle") else "")
                           + (" (leído con Gemini)" if e.get("via_gemini") and f["tipo"] != "busqueda" else "")),
                "fuente_url": e.get("fuente_web"), "verificado": fecha,
            }
            if geo:
                ev["lat"], ev["lon"] = round(geo[0], 5), round(geo[1], 5)
                ev["km_casa"] = round(km(CASA, geo), 1)
            eventos.append(ev)

    eventos.sort(key=lambda e: e["inicio"])

    # "Merece el viaje": hasta ~100 km, fuera del filtro de 50 km
    nota_esp, lista_esp = fuente_especiales()
    resultados.append((nota_esp, lista_esp))
    especiales = []
    for e in lista_esp:
        if not e.get("titulo") or not e.get("inicio"):
            continue
        ini = date.fromisoformat(e["inicio"][:10])
        fin = date.fromisoformat(e["fin"][:10]) if e.get("fin") else ini
        if fin < HOY or ini > HOY + timedelta(days=DIAS_ESPECIALES + 1):
            continue
        geo = e.get("geo")
        if not geo:
            texto = sin_acentos(" ".join([e.get("lugar", ""), e["titulo"]]))
            geo = next((por_nombre[n][:2] for n in nombres if re.search(r"\b" + re.escape(n) + r"\b", texto)), None)
        d = round(km(CASA, geo), 1) if geo else None
        if d is not None and d > 115:
            continue  # Gemini se ha ido demasiado lejos
        ev = {
            "id": "es-" + hashlib.sha1((e["titulo"] + e["inicio"]).encode()).hexdigest()[:12],
            "titulo": e["titulo"], "inicio": e["inicio"], "fin": e.get("fin"),
            "todo_el_dia": e.get("todo_el_dia", False), "lugar": e.get("lugar") or "",
            "descripcion": e.get("descripcion") or "", "por_que": e.get("por_que") or "",
            "url": e.get("url") if e.get("url") and permitido(e["url"]) else e.get("fuente_web"),
            "fuente": "Búsqueda web" + (" · " + e["fuente_detalle"] if e.get("fuente_detalle") else ""),
            "fuente_url": e.get("fuente_web"), "verificado": fecha,
        }
        if geo:
            ev["lat"], ev["lon"], ev["km_casa"] = round(geo[0], 5), round(geo[1], 5), d
        especiales.append(ev)

    anterior = leer_json("eventos.json", {}) or {}

    def vigente(e):
        return (e.get("fin") or e["inicio"])[:10] >= fecha

    # Si una fuente ha fallado entera esta semana (p. ej. Gemini sin cupo o caído), se conservan
    # sus eventos de la semana anterior que aún no han pasado, en vez de perderlos.
    caidas = [n["nombre"] for n, _ in resultados
              if not n.get("eventos") and n.get("intentos") and not any(i.get("ok") for i in n["intentos"])]
    if eventos and caidas:
        ids = {e["id"] for e in eventos}
        rescatados = [e for e in anterior.get("eventos", [])
                      if e["id"] not in ids and e.get("lat") and vigente(e)
                      and any(e.get("fuente", "").startswith(c) for c in caidas)]
        if rescatados:
            eventos = sorted(eventos + rescatados, key=lambda e: e["inicio"])
            print(f"Aviso: fallaron {', '.join(caidas)}; mantengo {len(rescatados)} eventos suyos anteriores.",
                  file=sys.stderr)
    if not especiales and not nota_esp.get("eventos") and not any(i.get("ok") for i in nota_esp["intentos"]):
        especiales = [e for e in anterior.get("especiales", []) if vigente(e)]

    if not eventos and anterior.get("eventos"):
        # si todo falla, conservar los eventos aún vigentes de la semana anterior
        eventos = [e for e in anterior["eventos"] if e.get("lat") and (e.get("fin") or e["inicio"])[:10] >= fecha]
        print("Aviso: ninguna fuente dio eventos; mantengo los vigentes anteriores.", file=sys.stderr)

    guardar_json("eventos.json", {"actualizado": fecha, "eventos": eventos, "especiales": especiales, "anuales": anuales(eventos, por_nombre, nombres)})
    guardar_json("informe_eventos.json", {
        "actualizado": fecha, "gemini_activo": bool(GEMINI_KEY), "gemini_modelos": USADOS,
        "fuentes": [n for n, _ in resultados],
    })
    ok = [n["nombre"] + f" ({n['metodo']}: {n['eventos']})" for n, _ in resultados if n.get("eventos")]
    print(f"Eventos: {len(eventos)} · fuentes con datos: {', '.join(ok) or 'ninguna'} · Gemini: {USADOS or ('sin respuesta' if GEMINI_KEY else 'sin clave')}")


if __name__ == "__main__":
    if "--prueba-gemini" in sys.argv:
        sys.exit(prueba_gemini())
    main()
