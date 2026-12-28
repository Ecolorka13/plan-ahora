import sys,os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import especies as E
from comun import leer_json
f=leer_json("especies.json")["especies"]; E.completar_fotos(f); E.guardar(f)
