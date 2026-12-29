"""Sección «Pueblos y aldeas»: núcleos habitados a menos de 50 km, de OpenStreetMap.

De cada uno guarda su municipio (por el límite administrativo, no por cercanía), los habitantes si
OpenStreetMap los dice, y los servicios básicos que hay dentro (iglesia, agua potable, tienda, parada…).
Los sitios para ver, comer y andar NO se guardan aquí: la app los junta con siempre.json en el móvil.

Portugal queda fuera: tiene su sección, «Portugal y escapadas».

Genera datos/pueblos.json. Si Overpass falla, se queda el archivo anterior.
Uso: python scripts/pueblos.py
"""
import re
import sys

from comun import CASA, RADIO_KM, guardar_json, hoy, km, leer_json
from siempre import consultar

A = f"around:{RADIO_KM * 1000},{CASA[0]},{CASA[1]}"
NUCLEOS = f"""(
  node({A})["place"~"^(town|village|hamlet)$"]["name"];
  way({A})["place"~"^(town|village|hamlet)$"]["name"];
)->.p;"""

# Primero los núcleos; luego cada municipio (y Portugal) seguido de los núcleos que tiene dentro
CONSULTA = f"""
[out:json][timeout:240];
{NUCLEOS}
.p out center tags;
area["ISO3166-1"="PT"]["admin_level"="2"]->.pt;
.pt out tags;
nwr.p(area.pt);
out ids;
rel({A})["boundary"="administrative"]["admin_level"="8"];
map_to_area->.municipios;
foreach.municipios->.m(
  .m out tags;
  nwr.p(area.m);
  out ids;
);
"""

# Hasta dónde llega cada núcleo (en metros) para contar un servicio como suyo
ALCANCE = {"Pueblo": 900, "Aldea": 500}
CONSULTA_SERVICIOS = f"""
[out:json][timeout:240];
{NUCLEOS}
(
  nwr(around.p:900)["amenity"~"^(place_of_worship|drinking_water|fountain|fuel|pharmacy|atm|bank|clinic|doctors|bbq)$"];
  nwr(around.p:900)["shop"~"^(convenience|supermarket|bakery|general)$"];
  nwr(around.p:900)["leisure"~"^(playground|picnic_table)$"];
  nwr(around.p:900)["tourism"="picnic_site"];
  nwr(around.p:900)["railway"~"^(station|halt)$"];
  nwr(around.p:900)["highway"="bus_stop"];
);
out center tags;
"""


def servicio(t):
    """Clase de servicio, o None. Los iconos y los textos los pone la app."""
    if t.get("disused") == "yes" or t.get("abandoned") == "yes" or t.get("access") in ("private", "no"):
        return None
    a = t.get("amenity")
    if a == "drinking_water" or (a == "fountain" and t.get("drinking_water") == "yes"):
        return None if t.get("drinking_water") == "no" else "agua"
    if a in ("clinic", "doctors"):
        return "medico"
    if a in ("atm", "bank"):
        return "cajero" if a == "atm" or t.get("atm") == "yes" else None
    if a:
        return {"place_of_worship": "iglesia", "fountain": "fuente", "fuel": "gasolinera",
                "pharmacy": "farmacia", "bbq": "merendero"}.get(a)
    if t.get("shop"):
        return "panaderia" if t["shop"] == "bakery" else "tienda"
    if t.get("leisure") == "playground":
        return "parque"
    if t.get("leisure") == "picnic_table" or t.get("tourism") == "picnic_site":
        return "merendero"
    if t.get("railway"):
        return None if t.get("station") == "subway" else "tren"
    return "bus" if t.get("highway") == "bus_stop" else None


def posicion(el):
    c = el if "lat" in el else el.get("center", {})
    return (c["lat"], c["lon"]) if "lat" in c else None


def nombre_de(t):
    return (t.get("name:es") or t.get("name") or "").strip()


def leer_nucleos(elementos, fecha):
    """Convierte la respuesta de CONSULTA en la lista de pueblos y aldeas, sin Portugal ni repetidos."""
    nucleos, portugal, municipio = {}, set(), {}
    dentro_de = None  # el último límite leído: lo que viene detrás está dentro
    for el in elementos:
        t = el.get("tags", {})
        if el["type"] == "area":
            dentro_de = t
        elif dentro_de is None:
            if posicion(el) and nombre_de(t):
                nucleos[(el["type"], el["id"])] = (t, posicion(el))
        elif dentro_de.get("ISO3166-1") == "PT":
            portugal.add((el["type"], el["id"]))
        else:
            municipio[(el["type"], el["id"])] = dentro_de

    lugares = []
    # Los nodos antes que los contornos: si un sitio está de las dos formas, vale el nodo
    for clave, (t, pos) in sorted(nucleos.items(), key=lambda x: (x[0][0] != "node", x[0][1])):
        if clave in portugal:
            continue
        nombre, m = nombre_de(t), municipio.get(clave, {})
        nombre_mun = nombre_de(m)
        # Mismo nombre y mismo municipio, pegados: es el mismo. En otro municipio, no (hay dos Las Chinas juntas)
        if any(x["nombre"].lower() == nombre.lower() and x.get("municipio", "") == nombre_mun
               and km(pos, (x["lat"], x["lon"])) < 1 for x in lugares):
            continue
        cabecera = nombre.lower() == nombre_mun.lower()
        habitantes = re.sub(r"[.\s]", "", t.get("population", ""))
        lugar = {
            "id": f"pueblo-{clave[0][0]}{clave[1]}",
            "nombre": nombre,
            "categoria": "pueblo",
            "tipo": "Pueblo" if cabecera or t["place"] in ("town", "village") else "Aldea",
            "municipio": nombre_mun or None,
            "lat": round(pos[0], 6), "lon": round(pos[1], 6),
            "km_casa": round(km(CASA, pos), 1),
            "habitantes": int(habitantes) if habitantes.isdigit() and int(habitantes) else None,
            "habitantes_fecha": (t.get("population:date") or t.get("source:population:date") or "")[:4] or None,
            "web": t.get("website") or (m.get("website") if cabecera else None),
            "wikipedia": t.get("wikipedia") or (m.get("wikipedia") if cabecera else None),
            "wikidata": t.get("wikidata") or (m.get("wikidata") if cabecera else None),
            "commons": t.get("wikimedia_commons"),
            "imagen": t.get("image"),
            "fuente": "OpenStreetMap",
            "fuente_url": f"https://www.openstreetmap.org/{clave[0]}/{clave[1]}",
            "verificado": fecha,
        }
        if not lugar["wikipedia"] or not lugar["wikipedia"].startswith("es:"):
            lugar["wikipedia"] = None  # la app llega a la española con wikidata
        lugares.append({k: v for k, v in lugar.items() if v is not None})
    lugares.sort(key=lambda x: x["km_casa"])
    return lugares


def poner_servicios(lugares, elementos):
    """Cada servicio va a su núcleo más cercano, si cae dentro de su alcance. Se guarda el más céntrico de cada clase."""
    for x in lugares:
        x["servicios"] = []
    for el in elementos:
        t, pos = el.get("tags", {}), posicion(el)
        clase = servicio(t)
        if not clase or not pos:
            continue
        cerca = min(lugares, key=lambda x: km(pos, (x["lat"], x["lon"])))
        d = round(km(pos, (cerca["lat"], cerca["lon"])) * 1000)
        if d > ALCANCE[cerca["tipo"]]:
            continue
        nuevo = {"clase": clase, "n": 1, "nombre": nombre_de(t) or None, "lat": round(pos[0], 6), "lon": round(pos[1], 6), "_d": d}
        previo = next((s for s in cerca["servicios"] if s["clase"] == clase), None)
        if previo is None:
            cerca["servicios"].append(nuevo)
        elif d < previo["_d"]:
            previo.update({**nuevo, "n": previo["n"] + 1})
        else:
            previo["n"] += 1
    for x in lugares:
        x["servicios"] = [{k: v for k, v in s.items() if k != "_d" and v is not None}
                          for s in sorted(x["servicios"], key=lambda s: s["clase"])]
        if not x["servicios"]:
            del x["servicios"]


def main():
    fecha = hoy()
    lugares = leer_nucleos(consultar(CONSULTA).get("elements", []), fecha)
    con_municipio = sum("municipio" in x for x in lugares)
    # Overpass a veces corta a medias: mejor los datos de la semana pasada que unos incompletos
    if len(lugares) < 80 or con_municipio < len(lugares) * 0.8:
        raise SystemExit(f"Solo {len(lugares)} núcleos ({con_municipio} con municipio): no sobrescribo los datos.")
    try:
        poner_servicios(lugares, consultar(CONSULTA_SERVICIOS).get("elements", []))
    except SystemExit as e:
        print("Servicios: Overpass no responde, mantengo los anteriores:", e, file=sys.stderr)
        antes = {x["id"]: x.get("servicios") for x in (leer_json("pueblos.json", {}) or {}).get("lugares", [])}
        for x in lugares:
            x.pop("servicios", None)
            if antes.get(x["id"]):
                x["servicios"] = antes[x["id"]]
    guardar_json("pueblos.json", {
        "actualizado": fecha,
        "radio_km": RADIO_KM,
        "fuente": "OpenStreetMap (Overpass API) · © colaboradores de OpenStreetMap, ODbL",
        "lugares": lugares,
    })
    print(f"Pueblos: {sum(x['tipo'] == 'Pueblo' for x in lugares)}, aldeas: {sum(x['tipo'] == 'Aldea' for x in lugares)}, "
          f"con municipio: {con_municipio}, con servicios: {sum('servicios' in x for x in lugares)}")


if __name__ == "__main__":
    main()
