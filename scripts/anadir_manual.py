"""Convierte el formulario «Añadir un plan» (issue de GitHub) en una entrada de datos/manual.json."""
import os
import re
import sys
import unicodedata

from comun import CASA, guardar_json, hoy, km, leer_json
from etiquetas import reglas, vocabulario, norm


def sin_acentos(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def campos(cuerpo):
    """El formulario llega como '### Pregunta\\n\\nrespuesta'."""
    partes = re.split(r"^###\s+", cuerpo, flags=re.M)
    salida = {}
    for p in partes[1:]:
        etiqueta, _, valor = p.partition("\n")
        valor = valor.strip()
        salida[re.sub(r"[^a-z0-9 ]", "", sin_acentos(etiqueta)).strip()] = "" if valor == "_No response_" else valor
    return salida


def fecha(txt):
    m = re.search(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})", txt or "")
    if not m:
        m2 = re.search(r"(\d{4})-(\d{2})-(\d{2})", txt or "")
        return f"{m2.group(1)}-{m2.group(2)}-{m2.group(3)}" if m2 else None
    d, mes, a = int(m.group(1)), int(m.group(2)), int(m.group(3))
    a = a + 2000 if a < 100 else a
    return f"{a:04d}-{mes:02d}-{d:02d}"


def main():
    c = campos(os.environ.get("CUERPO", ""))
    get = lambda clave: next((v for k, v in c.items() if k.startswith(clave)), "")  # noqa: E731
    titulo, pueblo = get("nombre"), get("pueblo")
    municipios = (leer_json("municipios.json", {}) or {}).get("municipios", [])
    m = next((x for x in municipios if sin_acentos(x["nombre"]) == sin_acentos(pueblo)), None) \
        or next((x for x in municipios if sin_acentos(pueblo) in sin_acentos(x["nombre"])), None)
    if not titulo or not m:
        print("mensaje=No he podido añadirlo: revisa que el nombre y el pueblo estén bien escritos (el pueblo tiene que estar a menos de 50 km).")
        return
    datos = leer_json("manual.json", {"planes": [], "eventos": []})
    numero = os.environ.get("NUMERO", "")
    base = {
        "id": f"manual-{numero}", "lat": m["lat"], "lon": m["lon"], "municipio": m["nombre"],
        "lugar": get("sitio"), "descripcion": get("notas"), "url": get("enlace") or None,
        "fuente": "Añadido a mano", "fuente_url": get("enlace") or None, "verificado": hoy(),
        "km_casa": round(km(CASA, (m["lat"], m["lon"])), 1),
    }
    # palabras clave: las elegidas en la lista y las escritas a mano (si coinciden con una de la lista, se usa esa)
    voc = vocabulario()
    por_texto = {}
    for k, v in voc.items():
        for t in [v["nombre"]] + v.get("sinonimos", []):
            por_texto[norm(t)] = k
    elegidas = [x.strip() for x in re.split(r"[,\n]", get("palabras clave")) if x.strip()]
    otras = [x.strip() for x in re.split(r"[,;\n]", get("otras")) if x.strip()]
    base["etiquetas_manual"] = sorted({por_texto[norm(x)] for x in elegidas + otras if norm(x) in por_texto})
    sueltas = [x for x in otras if norm(x) not in por_texto]
    if sueltas:
        base["palabras_extra"] = ", ".join(sueltas)
    for lista in ("planes", "eventos"):
        datos[lista] = [x for x in datos.get(lista, []) if x.get("id") != base["id"]]  # si se edita, se reemplaza
    if get("que es").startswith("Evento"):
        fechas = re.split(r"\s+(?:-|a|al|hasta)\s+", get("fecha"))
        ini, fin = fecha(fechas[0]), fecha(fechas[1]) if len(fechas) > 1 else None
        if not ini:
            print("mensaje=Falta la fecha del evento (por ejemplo 5/12/2026).")
            return
        hora = re.search(r"(\d{1,2})[:.h](\d{2})", get("hora"))
        inicio = f"{ini}T{int(hora.group(1)):02d}:{hora.group(2)}" if hora else ini
        datos["eventos"].append({**base, "titulo": titulo, "inicio": inicio, "fin": fin, "todo_el_dia": not hora})
        texto = f"Añadido: {titulo} ({m['nombre']}, {ini}). Saldrá en la app en un par de minutos."
    else:
        datos["planes"].append({**base, "nombre": titulo, "categoria": "visitar", "tipo": "Añadido a mano",
                                "localidad": m["nombre"]})
        texto = f"Añadido: {titulo} ({m['nombre']}). Saldrá en la app en un par de minutos."
    for lista, tf in (("planes", "sitio"), ("eventos", "evento")):
        for x in datos[lista]:
            x["etiquetas"] = sorted((reglas(x, tf) | set(x.get("etiquetas_manual") or [])) & set(voc))
    guardar_json("manual.json", datos)
    print("mensaje=" + texto.replace("\n", " "))


if __name__ == "__main__":
    sys.exit(main())
