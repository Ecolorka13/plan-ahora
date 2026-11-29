"""Capa "Siempre": descarga de OpenStreetMap (Overpass) los planes fijos a menos de 50 km.

Genera datos/siempre.json y datos/municipios.json.
"""
import json
import sys
import time
import urllib.parse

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
  nwr({A})["amenity"~"^(restaurant|cafe|bar|pub|biergarten)$"]["name"];
  nwr({A})["natural"~"^(peak|waterfall|cave_entrance|spring|gorge)$"]["name"];
  nwr({A})["leisure"~"^(nature_reserve|swimming_area|bird_hide)$"]["name"];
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
}


def categoria(t):
    if t.get("tourism") in ("museum", "gallery"):
        return "museo"
    if t.get("amenity") in ("restaurant", "cafe", "bar", "pub", "biergarten"):
        return "comer"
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
        ("natural", "peak"): "Cumbre", ("natural", "waterfall"): "Cascada",
        ("natural", "cave_entrance"): "Cueva", ("natural", "spring"): "Fuente",
        ("natural", "gorge"): "Garganta", ("leisure", "nature_reserve"): "Espacio natural",
        ("leisure", "swimming_area"): "Zona de baño", ("leisure", "bird_hide"): "Observatorio de aves",
        ("route", "hiking"): "Ruta de senderismo", ("route", "foot"): "Ruta a pie",
        ("route", "bicycle"): "Ruta en bici", ("route", "mtb"): "Ruta en bici de montaña",
    }
    for clave in ("tourism", "amenity", "route", "historic", "natural", "leisure"):
        if clave in t and (clave, t[clave]) in mapa:
            return mapa[(clave, t[clave])]
    return "Lugar de interés"


def consultar():
    ultimo = None
    for intento in range(3):
        for url in SERVIDORES:
            try:
                print("Consultando", url, file=sys.stderr)
                txt = pedir(url, datos="data=" + urllib.parse.quote(CONSULTA),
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
        if t.get("amenity") in ("restaurant", "cafe", "bar", "pub") and t.get("disused") == "yes":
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
            "telefono": t.get("phone") or t.get("contact:phone"),
            "horario": t.get("opening_hours"),
            "cocina": t.get("cuisine"),
            "descripcion": t.get("description:es") or t.get("description"),
            "wikipedia": t.get("wikipedia"),
            "localidad": t.get("addr:city") or t.get("is_in:municipality"),
            "distancia_ruta": t.get("distance"),
            "altura": t.get("ele") if t.get("natural") == "peak" else None,
        }
        plan.update({k: v for k, v in extra.items() if v})
        planes.append(plan)

    if len(planes) < 50:
        raise SystemExit(f"Solo {len(planes)} planes: algo ha ido mal, no sobrescribo los datos.")

    planes.sort(key=lambda p: p["km_casa"])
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


if __name__ == "__main__":
    main()
