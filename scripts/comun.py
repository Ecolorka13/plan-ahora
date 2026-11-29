"""Utilidades compartidas por los scripts de datos de PLAN AHORA (solo librería estándar)."""
import json
import math
import os
import ssl
import urllib.error
import urllib.request
from datetime import datetime, timezone, timedelta

CASA = (37.90125, -6.79731)
RADIO_KM = 50
RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATOS = os.path.join(RAIZ, "datos")
UA = "PlanAhora/1.0 (+https://github.com/Ecolorka13/plan-ahora)"
ZONA = timezone(timedelta(hours=1))  # hora peninsular (aprox.; solo para fechas)


def hoy():
    return datetime.now(ZONA).date().isoformat()


def km(a, b):
    """Distancia en km entre dos puntos (lat, lon)."""
    r = 6371.0
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    d = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(d))


def pedir(url, datos=None, cabeceras=None, timeout=25):
    """Descarga una URL y devuelve el texto. Lanza excepción si falla."""
    h = {"User-Agent": UA, "Accept-Language": "es-ES,es;q=0.9"}
    if cabeceras:
        h.update(cabeceras)
    if isinstance(datos, str):
        datos = datos.encode("utf-8")
    req = urllib.request.Request(url, data=datos, headers=h)
    try:
        r = urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context())
    except urllib.error.URLError as e:
        if not isinstance(getattr(e, "reason", None), ssl.SSLError):
            raise
        # Muchas webs municipales tienen la cadena de certificados incompleta:
        # solo se leen datos públicos, así que se reintenta sin verificar.
        ctx = ssl._create_unverified_context()
        try:
            ctx.set_ciphers("DEFAULT@SECLEVEL=1")
        except ssl.SSLError:
            pass
        r = urllib.request.urlopen(req, timeout=timeout, context=ctx)
    with r:
        crudo = r.read(6_000_000)
        juego = r.headers.get_content_charset() or "utf-8"
    try:
        return crudo.decode(juego, errors="replace")
    except LookupError:
        return crudo.decode("utf-8", errors="replace")


def leer_json(nombre, defecto=None):
    ruta = os.path.join(DATOS, nombre)
    if not os.path.exists(ruta):
        return defecto
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)


def guardar_json(nombre, objeto):
    os.makedirs(DATOS, exist_ok=True)
    ruta = os.path.join(DATOS, nombre)
    with open(ruta, "w", encoding="utf-8") as f:
        json.dump(objeto, f, ensure_ascii=False, indent=1)
        f.write("\n")
