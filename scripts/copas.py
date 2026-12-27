"""Sección «De copas»: marca en siempre.json los locales de ocio nocturno.

En España muchos bares de tapas están en OpenStreetMap como amenity=pub, así que esa etiqueta sola no
basta. Entran las discotecas, los que se llaman «Pub…» y los revisados a mano en datos/copas.json.

Los que entran solos y nadie ha tocado en OpenStreetMap en ANOS_FIABLE años quedan «por confirmar».

Cada local lleva el campo copas: "si" o "por_confirmar".
Uso suelto (sin descargar nada): python scripts/copas.py
"""
import re

from comun import CASA, guardar_json, hoy, km, leer_json

NOMBRE_PUB = re.compile(r"\b(pub|disco|discoteca|disco-?pub)\b", re.I)
ANOS_FIABLE = 5
CAMPOS = ("tipo", "copas", "referencia", "referencia_url", "consultado")


def aplicar(planes):
    """Devuelve la lista de planes con los locales de copas marcados y los añadidos a mano."""
    d = leer_json("copas.json", {}) or {}
    confirmados, dudosos = d.get("confirmados", {}), d.get("por_confirmar", {})
    excluidos, anadir = d.get("excluidos", {}), d.get("anadir", [])
    a_mano = {x["id"] for x in anadir}
    limite = f"{int(hoy()[:4]) - ANOS_FIABLE}{hoy()[4:]}"
    planes = [p for p in planes if p["id"] not in a_mano]
    for p in planes:
        p.pop("copas", None)
        pid = p["id"]
        if pid in excluidos:
            continue
        if pid in confirmados:
            c = confirmados[pid]
            p["copas"] = "si"
            p.update({k: c[k] for k in CAMPOS if c.get(k)})
            for k in ("telefono", "horario"):  # lo que diga OpenStreetMap manda
                if c.get(k):
                    p.setdefault(k, c[k])
        elif pid in dudosos:
            p["copas"] = "por_confirmar"
        elif p.get("tipo") == "Discoteca" or (p.get("categoria") == "comer" and NOMBRE_PUB.search(p["nombre"])):
            p["copas"] = "si" if p.get("editado_osm", "") >= limite else "por_confirmar"
    for x in anadir:
        planes.append({**x, "categoria": "copas", "km_casa": round(km(CASA, (x["lat"], x["lon"])), 1)})
    planes.sort(key=lambda p: p["km_casa"])
    ids = {p["id"] for p in planes}
    faltan = [v.get("nombre", k) for k, v in {**confirmados, **dudosos}.items() if k not in ids]
    if faltan:
        print("De copas: ya no están en OpenStreetMap:", ", ".join(faltan))
    print("De copas:", sum(p.get("copas") == "si" for p in planes), "confirmados y",
          sum(p.get("copas") == "por_confirmar" for p in planes), "por confirmar")
    return planes


if __name__ == "__main__":
    datos = leer_json("siempre.json")
    datos["planes"] = aplicar(datos["planes"])
    guardar_json("siempre.json", datos)
