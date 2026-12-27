"""Capa "Siempre": descarga de OpenStreetMap (Overpass) los planes fijos a menos de 50 km.

Genera datos/siempre.json y datos/municipios.json.
"""
import json
import re
import sys
import time
import urllib.parse

from copas import aplicar as marcar_copas
from comun import CASA, RADIO_KM, guardar_json, hoy, km, pedir, leer_json

SERVIDORES = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

A = f"around:{RADIO_KM * 1000},{CASA[0]},{CASA[1]}"
CONSULTA = f"""
[out:json][timeout:240];
(
  nwr({A})["tourism"~"^(attraction|viewpoint|museum|gallery|picnic_site|zoo|theme_park)$"]["name"];
  nwr({A})["historic"]["historic"!~"^(boundary_stone|milestone|wayside_cross|wayside_shrine|memorial|yes|district|railway|pillory|marker)$"]["name"];
  nwr({A})["amenity"="place_of_worship"]["heritage"]["name"];
  nwr({A})["amenity"~"^(restaurant|cafe|bar|pub|biergarten|nightclub)$"]["name"];
  nwr({A})["natural"~"^(peak|waterfall|cave_entrance|spring|gorge)$"]["name"];
  nwr({A})["leisure"~"^(nature_reserve|swimming_area|bird_hide|bathing_place)$"]["name"];
  nwr({A})["natural"="beach"]["name"];
  nwr({A})["natural"="water"]["water"~"^(reservoir|lake|river)$"]["name"];
  nwr({A})["leisure"="swimming_pool"]["access"~"^(yes|public|permissive)$"]["name"];
  nwr({A})["shop"~"^(cheese|butcher|deli|farm|honey|wine)$"]["name"];
  nwr({A})["craft"~"^(cheese_maker|beekeeper|winery|distillery|confectionery)$"]["name"];
  nwr({A})["shop"]["name"~"jam[oó]n|ib[eé]ric|embutid|chacin|secadero|queso|miel",i];
  nwr({A})["dog"~"^(yes|leashed|unleashed)$"]["name"];
  relation({A})["route"~"^(hiking|foot|bicycle|mtb)$"]["name"];
  node({A})["place"~"^(town|village|hamlet)$"]["name"];
);
out center tags meta;
"""

CATEGORIAS = {
    "museo": "Museos",
    "visitar": "Visitar",
    "comer": "Comer",
    "ruta": "Rutas",
    "naturaleza": "Naturaleza",
    "agua": "Agua y baño",
    "productor": "Productores",
    "copas": "Copas",
}

PRODUCTO = re.compile(r"jam[oó]n|ib[eé]ric|embutid|chacin|secadero|queso|miel", re.I)
SHOPS_PRODUCTOR = ("cheese", "butcher", "deli", "farm", "honey", "wine")
CRAFTS_PRODUCTOR = ("cheese_maker", "beekeeper", "winery", "distillery", "confectionery")


def es_productor(t):
    return (t.get("shop") in SHOPS_PRODUCTOR or t.get("craft") in CRAFTS_PRODUCTOR
            or (t.get("shop") and PRODUCTO.search(t.get("name", ""))))


def categoria(t):
    if es_productor(t) and not t.get("amenity"):
        return "productor"
    if t.get("leisure") in ("swimming_area", "bathing_place", "swimming_pool") or t.get("natural") in ("beach", "water"):
        return "agua"
    if t.get("tourism") in ("museum", "gallery"):
        return "museo"
    if t.get("amenity") in ("restaurant", "cafe", "bar", "pub", "biergarten"):
        return "comer"
    if t.get("amenity") == "nightclub":
        return "copas"
    if t.get("route"):
        return "ruta"
    if t.get("natural") or t.get("leisure") or t.get("tourism") in ("viewpoint", "picnic_site"):
        return "naturaleza"
    return "visitar"


def tipo_legible(t):
    """Texto corto del tipo de sitio, en español."""
    mapa = {
        ("tourism", "attraction"): "Lugar de interés", ("tourism", "viewpoint"): "Mirador",
        ("tourism", "museum"): "Museo", ("tourism", "gallery"): "Galería de arte",
        ("tourism", "picnic_site"): "Área de picnic", ("tourism", "zoo"): "Zoo",
        ("tourism", "theme_park"): "Parque temático",
        ("historic", "castle"): "Castillo", ("historic", "monument"): "Monumento",
        ("historic", "archaeological_site"): "Yacimiento arqueológico", ("historic", "ruins"): "Ruinas",
        ("historic", "fort"): "Fortaleza", ("historic", "mine"): "Mina histórica",
        ("historic", "manor"): "Casa señorial", ("historic", "tower"): "Torre",
        ("historic", "city_gate"): "Puerta histórica", ("historic", "monastery"): "Monasterio",
        ("historic", "aqueduct"): "Acueducto", ("historic", "bridge"): "Puente histórico",
        ("historic", "church"): "Iglesia histórica", ("historic", "dolmen"): "Dolmen",
        ("historic", "tomb"): "Tumba histórica", ("historic", "building"): "Edificio histórico",
        ("historic", "mosque"): "Mezquita histórica", ("historic", "chapel"): "Ermita histórica",
        ("historic", "palace"): "Palacio", ("historic", "house"): "Casa histórica",
        ("historic", "mill"): "Molino histórico", ("historic", "watermill"): "Molino de agua",
        ("historic", "lime_kiln"): "Horno de cal", ("historic", "castle_wall"): "Muralla",
        ("historic", "citywalls"): "Muralla", ("historic", "bullring"): "Plaza de toros",
        ("historic", "industrial"): "Patrimonio industrial", ("historic", "mine_shaft"): "Pozo minero",
        ("amenity", "place_of_worship"): "Templo histórico",
        ("amenity", "restaurant"): "Restaurante", ("amenity", "cafe"): "Cafetería",
        ("amenity", "bar"): "Bar", ("amenity", "pub"): "Pub", ("amenity", "biergarten"): "Terraza",
        ("amenity", "nightclub"): "Discoteca",
        ("natural", "peak"): "Cumbre", ("natural", "waterfall"): "Cascada",
        ("natural", "cave_entrance"): "Cueva", ("natural", "spring"): "Fuente",
        ("natural", "gorge"): "Garganta", ("leisure", "nature_reserve"): "Espacio natural",
        ("leisure", "swimming_area"): "Zona de baño", ("leisure", "bird_hide"): "Observatorio de aves",
        ("route", "hiking"): "Ruta de senderismo", ("route", "foot"): "Ruta a pie",
        ("route", "bicycle"): "Ruta en bici", ("route", "mtb"): "Ruta en bici de montaña",
        ("leisure", "bathing_place"): "Zona de baño", ("leisure", "swimming_pool"): "Piscina",
        ("natural", "beach"): "Playa",
        ("shop", "cheese"): "Quesería", ("shop", "butcher"): "Carnicería y chacinas",
        ("shop", "deli"): "Productos de la tierra", ("shop", "farm"): "Venta directa en granja",
        ("shop", "honey"): "Miel", ("shop", "wine"): "Vinos",
        ("craft", "cheese_maker"): "Quesería artesana", ("craft", "beekeeper"): "Apicultor",
        ("craft", "winery"): "Bodega", ("craft", "distillery"): "Destilería",
        ("craft", "confectionery"): "Dulces artesanos",
    }
    if t.get("natural") == "water":
        return {"reservoir": "Embalse", "lake": "Lago", "river": "Río"}.get(t.get("water"), "Agua")
    if t.get("shop") and not t.get("amenity") and ("shop", t["shop"]) not in mapa:
        n = t.get("name", "")
        if re.search(r"queso", n, re.I):
            return "Quesería"
        if re.search(r"miel", n, re.I):
            return "Miel"
        return "Jamones e ibéricos"
    for clave in ("shop", "craft", "tourism", "amenity", "route", "historic", "natural", "leisure"):
        if clave in t and (clave, t[clave]) in mapa:
            return mapa[(clave, t[clave])]
    return "Lugar de interés"


# Veterinarios: radio mayor, porque una urgencia puede merecer ir a Huelva, Sevilla o Badajoz
RADIO_VET_KM = 100
CONSULTA_VET = f"""
[out:json][timeout:180];
nwr(around:{RADIO_VET_KM * 1000},{CASA[0]},{CASA[1]})["amenity"="veterinary"];
out center tags meta;
"""


def telefono(t):
    return t.get("phone") or t.get("contact:phone") or t.get("contact:mobile") or t.get("mobile")


def direccion(t):
    calle = " ".join(x for x in (t.get("addr:street"), t.get("addr:housenumber")) if x)
    return ", ".join(x for x in (calle, t.get("addr:city")) if x) or None


def veterinarios(fecha):
    """Clínicas y hospitales veterinarios a menos de RADIO_VET_KM, con teléfono y horario si OSM los tiene."""
    try:
        datos = consultar(CONSULTA_VET)
    except SystemExit as e:
        print("Veterinarios: Overpass no responde, mantengo el archivo anterior:", e, file=sys.stderr)
        return
    lista, vistos = [], set()
    for el in datos.get("elements", []):
        t = el.get("tags", {})
        lat = el.get("lat", el.get("center", {}).get("lat"))
        lon = el.get("lon", el.get("center", {}).get("lon"))
        if lat is None or t.get("disused") == "yes":
            continue
        nombre = (t.get("name") or "").strip()
        clave = (nombre.lower(), round(lat, 3), round(lon, 3))
        if clave in vistos:
            continue
        vistos.add(clave)
        texto = " ".join([nombre, t.get("description", ""), t.get("healthcare:speciality", "")]).lower()
        horario = t.get("opening_hours")
        v = {
            "id": f"vet-{el['type'][0]}{el['id']}",
            "nombre": nombre or "Clínica veterinaria",
            "lat": round(lat, 6), "lon": round(lon, 6),
            "km_casa": round(km(CASA, (lat, lon)), 1),
            "telefono": telefono(t),
            "telefono_urgencias": t.get("emergency:phone"),
            "horario": horario,
            "web": t.get("website") or t.get("contact:website"),
            "direccion": direccion(t),
            "localidad": t.get("addr:city"),
            "urgencias": t.get("emergency") == "yes" or bool(horario and "24/7" in horario)
                         or "urgencia" in texto or "24 h" in texto or "24h" in texto,
            "hospital": "hospital" in texto,
            "fuente": "OpenStreetMap",
            "fuente_url": f"https://www.openstreetmap.org/{el['type']}/{el['id']}",
            "verificado": fecha,
        }
        lista.append({k: x for k, x in v.items() if x not in (None, "", False)})
    if not lista:
        print("Veterinarios: 0 resultados, mantengo el archivo anterior", file=sys.stderr)
        return
    lista.sort(key=lambda v: v["km_casa"])
    guardar_json("veterinarios.json", {
        "actualizado": fecha,
        "radio_km": RADIO_VET_KM,
        "fuente": "OpenStreetMap (Overpass API) · © colaboradores de OpenStreetMap, ODbL",
        "veterinarios": lista,
    })
    print(f"Veterinarios: {len(lista)} a menos de {RADIO_VET_KM} km")


# Portugal y escapadas: lo notable (con ficha en Wikidata) hasta RADIO_ESC_KM, separado por país.
# En Portugal entra todo, aunque esté cerca; en España solo lo que queda fuera del radio de 50 km.
RADIO_ESC_KM = 110


def consulta_escapadas(pais):
    z = f"(area.p)(around:{RADIO_ESC_KM * 1000},{CASA[0]},{CASA[1]})"
    return f"""
[out:json][timeout:240];
area["ISO3166-1"="{pais}"][admin_level=2]->.p;
(
  nwr{z}["tourism"~"^(attraction|museum|viewpoint|theme_park|zoo)$"]["name"]["wikidata"];
  nwr{z}["historic"~"^(castle|fort|archaeological_site|monastery|mine|aqueduct|city_gate|citywalls|palace|bridge)$"]["name"]["wikidata"];
  nwr{z}["leisure"="nature_reserve"]["name"]["wikidata"];
  nwr{z}["natural"~"^(cave_entrance|waterfall)$"]["name"]["wikidata"];
  nwr{z}["leisure"~"^(swimming_area|bathing_place)$"]["name"];
  nwr{z}["natural"="beach"]["name"];
);
out center tags;
"""


def escapadas(fecha):
    lugares, vistos = [], set()
    for pais in ("PT", "ES"):
        try:
            datos = consultar(consulta_escapadas(pais))
        except SystemExit as e:
            print(f"Escapadas {pais}: Overpass no responde, mantengo el archivo anterior:", e, file=sys.stderr)
            return
        for el in datos.get("elements", []):
            t = el.get("tags", {})
            lat = el.get("lat", el.get("center", {}).get("lat"))
            lon = el.get("lon", el.get("center", {}).get("lon"))
            nombre = (t.get("name:es") or t.get("name") or "").strip()
            if lat is None or not nombre:
                continue
            dist = km(CASA, (lat, lon))
            if pais == "ES" and dist <= RADIO_KM:
                continue
            clave = (nombre.lower(), round(lat, 2), round(lon, 2))
            if clave in vistos:
                continue
            vistos.add(clave)
            lugar = {
                "id": f"esc-{el['type'][0]}{el['id']}",
                "nombre": nombre,
                "pais": pais,
                "categoria": categoria(t),
                "tipo": tipo_legible(t),
                "lat": round(lat, 6), "lon": round(lon, 6),
                "km_casa": round(dist, 1),
                "web": t.get("website") or t.get("contact:website"),
                "telefono": telefono(t),
                "horario": t.get("opening_hours"),
                "wikipedia": t.get("wikipedia"),
                "wikidata": t.get("wikidata"),
                "commons": t.get("wikimedia_commons"),
                "imagen": t.get("image"),
                "localidad": t.get("addr:city"),
                "fuente": "OpenStreetMap",
                "fuente_url": f"https://www.openstreetmap.org/{el['type']}/{el['id']}",
                "verificado": fecha,
            }
            lugares.append({k: v for k, v in lugar.items() if v})
    if len(lugares) < 10:
        print(f"Escapadas: solo {len(lugares)} lugares, mantengo el archivo anterior", file=sys.stderr)
        return
    lugares.sort(key=lambda x: x["km_casa"])
    guardar_json("escapadas.json", {
        "actualizado": fecha,
        "radio_km": RADIO_ESC_KM,
        "fuente": "OpenStreetMap (Overpass API) · © colaboradores de OpenStreetMap, ODbL",
        "lugares": lugares,
    })
    print(f"Escapadas: {sum(x['pais'] == 'PT' for x in lugares)} en Portugal, {sum(x['pais'] == 'ES' for x in lugares)} en España")


def consultar(consulta=CONSULTA):
    ultimo = None
    for intento in range(3):
        for url in SERVIDORES:
            try:
                print("Consultando", url, file=sys.stderr)
                txt = pedir(url, datos="data=" + urllib.parse.quote(consulta),
                            cabeceras={"Content-Type": "application/x-www-form-urlencoded"}, timeout=300)
                return json.loads(txt)
            except Exception as e:  # noqa: BLE001
                ultimo = e
                print("  fallo:", e, file=sys.stderr)
        time.sleep(30)
    raise SystemExit(f"Overpass no responde: {ultimo}")


def main():
    datos = consultar()
    fecha = hoy()
    planes, municipios, vistos = [], [], set()
    for el in datos.get("elements", []):
        t = el.get("tags", {})
        if "lat" in el:
            lat, lon = el["lat"], el["lon"]
        elif "center" in el:
            lat, lon = el["center"]["lat"], el["center"]["lon"]
        else:
            continue
        nombre = (t.get("name:es") or t.get("name") or "").strip()
        if not nombre:
            continue
        if t.get("place"):
            municipios.append({"nombre": nombre, "lat": round(lat, 5), "lon": round(lon, 5), "tipo": t["place"]})
            continue
        if (t.get("amenity") or t.get("shop") or t.get("craft")) and t.get("disused") == "yes":
            continue
        if t.get("natural") == "peak" and not (t.get("wikidata") or t.get("wikipedia") or t.get("tourism")):
            try:
                if float(str(t.get("ele", "0")).replace(",", ".").split()[0]) < 800:
                    continue  # solo cumbres destacadas, para no llenar la lista de picos
            except ValueError:
                continue
        cat = categoria(t)
        clave = (nombre.lower(), cat, round(lat, 2), round(lon, 2))
        if clave in vistos:
            continue
        vistos.add(clave)
        osm_url = f"https://www.openstreetmap.org/{el['type']}/{el['id']}"
        plan = {
            "id": f"osm-{el['type'][0]}{el['id']}",
            "nombre": nombre,
            "categoria": cat,
            "tipo": tipo_legible(t),
            "lat": round(lat, 6),
            "lon": round(lon, 6),
            "km_casa": round(km(CASA, (lat, lon)), 1),
            "fuente": "OpenStreetMap",
            "fuente_url": osm_url,
            "verificado": fecha,
        }
        if el.get("timestamp"):
            plan["editado_osm"] = el["timestamp"][:10]
        extra = {
            "web": t.get("website") or t.get("contact:website") or t.get("url"),
            "telefono": telefono(t),
            "horario": t.get("opening_hours"),
            "cocina": t.get("cuisine"),
            "descripcion": t.get("description:es") or t.get("description"),
            "wikipedia": t.get("wikipedia"),
            "wikidata": t.get("wikidata"),
            "commons": t.get("wikimedia_commons"),
            "imagen": t.get("image"),
            "localidad": t.get("addr:city") or t.get("is_in:municipality"),
            "distancia_ruta": t.get("distance"),
            "altura": t.get("ele") if t.get("natural") == "peak" else None,
            "perros": {"yes": "si", "leashed": "atado", "unleashed": "si", "no": "no"}.get(t.get("dog")),
            "terraza": t.get("outdoor_seating") == "yes" or t.get("amenity") == "biergarten",
            "orientacion": t.get("direction") if t.get("tourism") == "viewpoint" else None,
            "temporada": t.get("seasonal") if t.get("seasonal") not in (None, "no") else None,
            "de_pago": {"yes": True, "no": False}.get(t.get("fee")),
        }
        plan.update({k: v for k, v in extra.items() if v or v is False and k == "de_pago"})
        planes.append(plan)

    if len(planes) < 50:
        raise SystemExit(f"Solo {len(planes)} planes: algo ha ido mal, no sobrescribo los datos.")

    planes = marcar_copas(planes)
    municipios.sort(key=lambda m: m["nombre"])
    guardar_json("siempre.json", {
        "actualizado": fecha,
        "fuente": "OpenStreetMap (Overpass API) · © colaboradores de OpenStreetMap, ODbL",
        "categorias": CATEGORIAS,
        "planes": planes,
    })
    guardar_json("municipios.json", {"actualizado": fecha, "municipios": municipios})
    resumen = {}
    for p in planes:
        resumen[p["categoria"]] = resumen.get(p["categoria"], 0) + 1
    print(f"Siempre: {len(planes)} planes {resumen}; {len(municipios)} municipios")
    veterinarios(fecha)
    escapadas(fecha)


if __name__ == "__main__":
    main()
