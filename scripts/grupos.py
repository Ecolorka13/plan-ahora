"""Sección «Planes en grupo»: próximas salidas con fecha de los grupos que las publican en su web.

Lee el calendario de cada grupo, abre la página de cada salida y se queda con las que empiezan en un
pueblo de la zona. Genera datos/salidas_grupo.json. Los grupos en sí se editan a mano en datos/grupos.json.
Si una web falla, se conservan sus salidas anteriores que aún no han pasado.
"""
import hashlib
import html
import re
import sys
import time
import unicodedata
from datetime import date, timedelta
from urllib.parse import urljoin, urlsplit
from urllib.robotparser import RobotFileParser

from comun import CASA, UA, guardar_json, hoy, km, leer_json, pedir

FUENTES = [
    {"grupo": "g-enclave", "nombre": "Enclave Deportivo", "calendario": "https://enclavedeportivo.com/",
     "enlace": r'<a\b[^>]*eael-grid-post-link[^>]*href="([^"#?]+)"'},
    {"grupo": "g-senderismo-sevilla", "nombre": "Senderismo Sevilla",
     "calendario": "https://senderismosevilla.net/calendario-proximas-excursiones", "enlace": r'<a\b[^>]*\bhref="([^"#?]+)"[^>]*>\s*Ver\s*</a>'},
]
MAX_PAGINAS = 50
MESES = {m: i + 1 for i, m in enumerate(
    "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre".split())}
DIAS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"]


def plano(s):
    """Minúsculas y sin tildes, con la misma longitud que el original."""
    return "".join(unicodedata.normalize("NFD", c)[0] for c in s).lower()


def texto_de(htm):
    t = re.sub(r"<(script|style|nav|header|footer)\b.*?</\1>", " ", htm, flags=re.S | re.I)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t))).strip()


def titulo_de(htm):
    m = re.search(r"<title[^>]*>(.*?)</title>", htm, re.S | re.I)
    t = re.sub(r"\s+", " ", html.unescape(m.group(1))).strip() if m else ""
    t = re.split(r"\s*-\s*(?:Enclave Deportivo|Senderismo Sevilla)", t)[0]
    return re.sub(r"\s*\|\s*\d{1,2}[^|]*$", "", t).strip()


def fecha_de(texto):
    m = re.search(r"Fecha:\s*(\d{1,2})/(\d{1,2})/(\d{4})", texto)
    if m:
        d, mes, a = map(int, m.groups())
    else:
        m = re.search(r"\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo),? (\d{1,2}) de ([a-z]+) (?:de |del )?(\d{4})",
                      plano(texto))
        if not m or m.group(2) not in MESES:
            return None
        d, mes, a = int(m.group(1)), MESES[m.group(2)], int(m.group(3))
    try:
        return date(a, mes, d)
    except ValueError:
        return None


def pueblo_en(texto, municipios):
    """Primer pueblo de la zona que se nombra (el de salida)."""
    t = re.sub(r"(?:reto|sierra)(?: de)? aracena", " ", plano(texto))
    mejor = None
    for m in municipios:
        x = re.search(r"\b" + re.escape(plano(m["nombre"])) + r"\b", t)
        if x and (mejor is None or (x.start(), -len(m["nombre"])) < (mejor[0], -len(mejor[1]["nombre"]))):
            mejor = (x.start(), m)
    return mejor[1] if mejor else None


def leer_salida(htm, url, fuente, municipios):
    """Ficha de la salida, o None si no tiene fecha futura o no empieza en un pueblo de la zona."""
    texto, titulo = texto_de(htm), titulo_de(htm)
    f = fecha_de(texto)
    if not f or f.isoformat() < hoy() or not titulo:
        return None
    punto = re.search(r"Punto de encuentro:\s*(.{3,60}?)\s*(\d{1,2}[:.]\d{2})\s*h", texto)
    m = pueblo_en(punto.group(1) if punto else titulo, municipios)
    if not m or km(CASA, (m["lat"], m["lon"])) > 50:
        return None
    hora = punto.group(2).replace(".", ":").zfill(5) if punto else None
    largo = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:km\b|kil[oó]metros)", texto, re.I)
    desnivel = re.search(r"(\d{3,4})\s*(?:m|metros)\b[^.]{0,12}\bdesnivel", texto, re.I)
    dificultad = re.search(r"Dificultad:\s*([^|.]{3,20}?)\s*(?:\||Duraci)", texto)
    precio = re.search(r"precio de esta excursi[oó]n es de ([^.]{2,60})\.", texto, re.I)
    precio = precio.group(1).strip() if precio else None
    if not precio:
        p = re.search(r"Precio:?[^|€]{0,20}?(\d+)\s*€", texto)
        precio = p.group(1) + " €" if p else None
    elif precio.endswith("socios"):
        precio = re.sub(r"(\d+)\s*€?\s*socios$", r"\1 € socios", precio).replace("€", " €").replace("  ", " ")
    cierre = re.search(r"inscripci[oó]n se cerrar[aá] el (\w+) anterior", texto, re.I)
    if cierre and plano(cierre.group(1)) in DIAS:
        cierre = f - timedelta(days=(f.weekday() - DIAS.index(plano(cierre.group(1)))) % 7 or 7)
    else:
        cierre = None
    detalle = [largo.group(1) + " km" if largo else "", desnivel.group(1) + " m de desnivel" if desnivel else "",
               "dificultad " + dificultad.group(1).lower() if dificultad else ""]
    s = {
        "id": "sg-" + hashlib.sha1((url + f.isoformat()).encode()).hexdigest()[:12], "grupo": fuente["grupo"],
        "titulo": titulo, "inicio": f.isoformat() + (f"T{hora}" if hora else ""), "fin": None, "todo_el_dia": False,
        "lugar": "", "municipio": m["nombre"], "lat": m["lat"], "lon": m["lon"],
        "km_casa": round(km(CASA, (m["lat"], m["lon"])), 1),
        "descripcion": ", ".join(x for x in detalle if x), "precio": precio,
        "cierre": cierre.isoformat() if cierre else None, "url": url,
        "fuente": fuente["nombre"], "fuente_url": url, "verificado": hoy(), "etiquetas": ["grupo", "rutas", "deporte"],
    }
    s["descripcion"] = s["descripcion"][:1].upper() + s["descripcion"][1:]
    return s


def leer_fuente(fuente, municipios):
    base = fuente["calendario"]
    partes = urlsplit(base)
    robots = RobotFileParser()
    robots.parse(pedir(f"{partes.scheme}://{partes.netloc}/robots.txt").splitlines())
    if not robots.can_fetch(UA, base):
        raise RuntimeError("su robots.txt no permite leer el calendario")
    portada = pedir(base)
    urls = []
    for h in re.findall(fuente["enlace"], portada):
        u = urljoin(base, html.unescape(h))
        if urlsplit(u).netloc == partes.netloc and u != base and u not in urls \
                and robots.can_fetch(UA, u):
            urls.append(u)
    if not urls:
        raise RuntimeError("el calendario no tiene enlaces a salidas (¿ha cambiado la web?)")
    salidas, leidas = [], 0
    for u in urls[:MAX_PAGINAS]:
        time.sleep(1)
        try:
            htm = pedir(u)
        except Exception as e:  # noqa: BLE001
            print(f"  Aviso: no pude abrir {u}: {str(e)[:100]}", file=sys.stderr)
            continue
        leidas += 1
        s = leer_salida(htm, u, fuente, municipios)
        if s:
            salidas.append(s)
        elif "aracena" in plano(titulo_de(htm)):
            print("  Aracena en el título, pero sin fecha futura o sin pueblo de salida:", u)
    if not leidas:
        raise RuntimeError("no se pudo abrir ninguna salida")
    print(f"{fuente['nombre']}: {len(urls)} páginas, {len(salidas)} salidas en la zona")
    return salidas


def main():
    municipios = (leer_json("municipios.json", {}) or {}).get("municipios", [])
    # sin aldeas: «La Presa» o «La Corte» aparecen en el nombre de rutas de cualquier otro sitio
    municipios = [m for m in municipios if m.get("tipo") != "hamlet"]
    anteriores = (leer_json("salidas_grupo.json", {}) or {}).get("salidas", [])
    salidas = []
    for f in FUENTES:
        try:
            salidas += leer_fuente(f, municipios)
        except Exception as e:  # noqa: BLE001
            quedan = [s for s in anteriores if s["grupo"] == f["grupo"] and s["inicio"][:10] >= hoy()]
            print(f"Aviso: {f['nombre']}: {str(e)[:150]}. Mantengo {len(quedan)} salidas anteriores.", file=sys.stderr)
            salidas += quedan
    salidas.sort(key=lambda s: s["inicio"])
    guardar_json("salidas_grupo.json", {"actualizado": hoy(), "salidas": salidas})


if __name__ == "__main__":
    main()
