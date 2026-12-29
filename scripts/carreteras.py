"""Red de carreteras de la zona (OpenStreetMap) -> datos/carreteras.bin, para que el móvil calcule solo los km por carretera.

- Hasta 62 km de la casa: todo lo transitable en coche (menos las pistas sin asfaltar). Hasta 128 km: carreteras principales y comarcales.
- Las carreteras cambian poco: solo se rehace si el archivo tiene más de 90 días (o con --forzar).
- Formato (enteros varint; «z» = con signo, zigzag; coordenadas en 1e-5 grados):
    'PAC1' · nº nodos · por nodo: z dlat, z dlon (respecto al anterior)
    nº tramos · por tramo: z da (respecto al tramo anterior), z (b-a), metros, km/h, marcas (1 = sentido único a->b, 2 = autovía: no se sale ni se entra),
    nº puntos intermedios · por punto: z dlat, z dlon (respecto al punto anterior, empezando en a)
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import date

from comun import CASA, DATOS, km, leer_json, guardar_json, hoy

SERVIDORES = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
CERCA_KM, LEJOS_KM, DIAS = 62, 128, 90
PRINCIPALES = "motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link"
MENORES = "unclassified|residential|living_street|road"
# Velocidad media realista por tipo (la sierra tiene muchas curvas), en km/h
VEL = {"motorway": 112, "trunk": 90, "primary": 70, "secondary": 60, "tertiary": 50, "unclassified": 38, "road": 35,
       "residential": 25, "living_street": 15, "service": 18, "track": 20}


def pedir(consulta):
    ultimo = None
    for _ in range(4):
        for url in SERVIDORES:
            try:
                req = urllib.request.Request(url, data=("data=" + urllib.parse.quote(consulta)).encode(),
                                             headers={"User-Agent": "osm-road-graph/1.0", "Content-Type": "application/x-www-form-urlencoded"})
                with urllib.request.urlopen(req, timeout=300) as r:
                    d = json.load(r)
                if "error" in d.get("remark", ""):
                    raise RuntimeError(d["remark"])
                return d["elements"]
            except Exception as e:  # noqa: BLE001
                ultimo = e
                print("  fallo:", url, e, file=sys.stderr)
        time.sleep(30)
    raise SystemExit(f"Overpass no responde: {ultimo}")


def descargar():
    vias = {}

    def cuadros(radio, n):
        dla, dlo = radio / 111.2, radio / (111.2 * math.cos(math.radians(CASA[0])))
        for i in range(n):
            for j in range(n):
                yield (CASA[0] - dla + 2 * dla * i / n, CASA[1] - dlo + 2 * dlo * j / n,
                       CASA[0] - dla + 2 * dla * (i + 1) / n, CASA[1] - dlo + 2 * dlo * (j + 1) / n)

    def tanda(radio, n, filtros):
        for c in cuadros(radio, n):
            caja = "(%.5f,%.5f,%.5f,%.5f)" % c
            els = pedir("[out:json][timeout:280];(" + "".join(f"way{f}{caja};" for f in filtros) + ");out body geom;")
            vias.update((e["id"], e) for e in els if e["type"] == "way")
            print(f"{radio} km {caja}: {len(els)} vías, {len(vias)} en total", file=sys.stderr)
            time.sleep(3)

    tanda(LEJOS_KM, 4, [f'["highway"~"^({PRINCIPALES})$"]'])
    tanda(CERCA_KM, 3, [f'["highway"~"^({MENORES})$"]', '["highway"="service"]["service"!~"parking_aisle|driveway|drive-through"]',
                        '["highway"="track"]["tracktype"="grade1"]', '["highway"="track"]["surface"~"^(asphalt|paved|concrete)$"]'])
    return vias.values()


def velocidad(t):
    v = VEL.get(t["highway"].replace("_link", ""), 30)
    if t["highway"].endswith("_link"):
        v = min(v, 50)
    try:
        v = min(v, float(t.get("maxspeed", "")) * 0.95)
    except ValueError:
        pass
    return max(5, v)


def simplificar(pts, tol=12.0):
    """Douglas-Peucker (metros); conserva los extremos."""
    if len(pts) < 3:
        return pts
    kx = 111200 * math.cos(math.radians(pts[0][0]))
    xy = [(p[1] * kx, p[0] * 111200) for p in pts]
    guarda, pila = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while pila:
        a, b = pila.pop()
        (x1, y1), (x2, y2) = xy[a], xy[b]
        dx, dy = x2 - x1, y2 - y1
        l2, peor, quien = dx * dx + dy * dy, tol, None
        for i in range(a + 1, b):
            x, y = xy[i]
            t = max(0, min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) if l2 else 0
            d = math.hypot(x - x1 - t * dx, y - y1 - t * dy)
            if d > peor:
                peor, quien = d, i
        if quien is not None:
            guarda.add(quien)
            pila += [(a, quien), (quien, b)]
    return [pts[i] for i in sorted(guarda)]


def construir(vias):
    buenas, usos, pos = [], defaultdict(int), {}
    for v in vias:
        t = v["tags"]
        if t.get("area") == "yes" or "geometry" not in v:
            continue
        acceso = t.get("motorcar") or t.get("motor_vehicle") or t.get("vehicle") or t.get("access") or "yes"
        if acceso in ("no", "private", "agricultural", "forestry", "military", "emergency"):
            continue
        nodos = v["nodes"]
        for n, g in zip(nodos, v["geometry"]):
            pos[n] = (g["lat"], g["lon"])
            usos[n] += 1
        usos[nodos[0]] += 1
        usos[nodos[-1]] += 1
        buenas.append((nodos, t))
    # Tramos entre cruces: [a, b, metros, segundos, marcas, puntos]
    tramos = []
    for nodos, t in buenas:
        grande = t["highway"].split("_")[0] in ("motorway", "trunk")
        ow = t.get("oneway")
        # El sentido único solo cuenta en autovías y nacionales: en un pueblo se puede ir andando
        unico = grande and (ow in ("yes", "1", "true", "-1") or t["highway"] == "motorway" or t.get("junction") == "roundabout")
        if unico and ow == "-1":
            nodos = nodos[::-1]
        marcas = (1 if unico else 0) | (2 if t["highway"].startswith("motorway") else 0)
        vel, ini = velocidad(t), 0
        for i in range(1, len(nodos)):
            if i == len(nodos) - 1 or usos[nodos[i]] > 1:
                trozo = nodos[ini:i + 1]
                pts = [pos[n] for n in trozo]
                m = sum(km(p, q) for p, q in zip(pts, pts[1:])) * 1000
                tramos.append([trozo[0], trozo[-1], m, m / vel * 3.6, marcas, pts])
                ini = i
    # Solo lo que se puede alcanzar desde la casa y permite volver a ella
    ida, vuelta = defaultdict(list), defaultdict(list)
    for a, b, _, _, mk, _ in tramos:
        ida[a].append(b); vuelta[b].append(a)
        if not mk & 1:
            ida[b].append(a); vuelta[a].append(b)

    def alcanza(g, s):
        visto, pila = {s}, [s]
        while pila:
            for y in g[pila.pop()]:
                if y not in visto:
                    visto.add(y); pila.append(y)
        return visto
    cercanos = sorted(set(ida) | set(vuelta), key=lambda n: km(CASA, pos[n]))[:40]
    ok = max((alcanza(ida, s) & alcanza(vuelta, s) for s in cercanos[::8]), key=len)
    tramos = [t for t in tramos if t[0] in ok and t[1] in ok]
    # Une tramos seguidos sin cruce
    en = defaultdict(set)
    for i, t in enumerate(tramos):
        en[t[0]].add(i); en[t[1]].add(i)
    for n in list(en):
        if len(en[n]) != 2:
            continue
        i, j = en[n]
        A, B = tramos[i], tramos[j]
        if A[4] != B[4] or A[0] == A[1] or B[0] == B[1]:
            continue
        if A[1] != n and B[1] == n:
            i, j, A, B = j, i, B, A
        if A[4] & 1:
            if A[1] != n or B[0] != n:
                continue
        else:
            if A[1] != n:
                A[0], A[1], A[5] = A[1], A[0], A[5][::-1]
            if B[0] != n:
                B[0], B[1], B[5] = B[1], B[0], B[5][::-1]
        if A[0] == B[1]:
            continue
        tramos[i] = [A[0], B[1], A[2] + B[2], A[3] + B[3], A[4], A[5] + B[5][1:]]
        tramos[j] = None
        en[B[1]].discard(j); en[B[1]].add(i)
        del en[n]
    return [t for t in tramos if t and t[2] > 0], pos


def escribir(tramos, pos):
    def var(n):
        while n > 127:
            out.append(n & 127 | 128); n >>= 7
        out.append(n)

    def z(n):
        var(n * 2 if n >= 0 else -n * 2 - 1)
    q = lambda p: (round(p[0] * 1e5), round(p[1] * 1e5))  # noqa: E731
    out = bytearray(b"PAC1")
    nodos = sorted({n for t in tramos for n in t[:2]}, key=lambda n: (int(pos[n][0] * 50), pos[n][1]))
    num = {n: i for i, n in enumerate(nodos)}
    var(len(nodos))
    la = lo = 0
    for n in nodos:
        y, x = q(pos[n])
        z(y - la); z(x - lo)
        la, lo = y, x
    tramos.sort(key=lambda t: (num[t[0]], num[t[1]]))
    var(len(tramos))
    ant = 0
    for a, b, m, s, marcas, pts in tramos:
        a, b = num[a], num[b]
        z(a - ant); z(b - a); ant = a
        var(max(1, round(m))); var(max(1, round(m / s * 3.6))); var(marcas)
        medio = [q(p) for p in simplificar(pts)]
        var(len(medio) - 2)
        y0, x0 = medio[0]
        for y, x in medio[1:-1]:
            z(y - y0); z(x - x0)
            y0, x0 = y, x
    with open(os.path.join(DATOS, "carreteras.bin"), "wb") as f:
        f.write(out)
    print(f"Carreteras: {len(nodos)} cruces, {len(tramos)} tramos, {sum(t[2] for t in tramos) / 1000:.0f} km, {len(out) / 1e6:.2f} MB")
    guardar_json("carreteras.json", {"actualizado": hoy(), "fuente": "OpenStreetMap (Overpass API) · © colaboradores de OpenStreetMap, ODbL",
                                     "cruces": len(nodos), "tramos": len(tramos)})


if __name__ == "__main__":
    previo = leer_json("carreteras.json")
    if previo and "--forzar" not in sys.argv and (date.today() - date.fromisoformat(previo["actualizado"])).days < DIAS:
        print("Carreteras: al día,", previo["actualizado"])
        raise SystemExit
    tramos, pos = construir(descargar())
    if len(tramos) < 5000:
        raise SystemExit(f"Solo {len(tramos)} tramos: algo ha ido mal, mantengo el archivo anterior")
    escribir(tramos, pos)
