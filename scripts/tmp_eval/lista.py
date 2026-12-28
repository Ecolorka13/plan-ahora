import sys, os, json, random
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from especies import binomio, CASA, pedir
import time, urllib.parse
def api(r, **p):
    p["fields"]="(taxon:(name:!t,rank:!t),observed_on:!t,location:!t,photos:(url:!t,license_code:!t),sounds:(file_url:!t,license_code:!t))"
    time.sleep(1); return json.loads(pedir("https://api.inaturalist.org/v2/"+r+"?"+urllib.parse.urlencode(p),timeout=60))
random.seed(1)
out=[]
def add(tipo, **p):
    vis={}
    for pag in (1,2):
        r=api("observations", lat=CASA[0], lng=CASA[1], quality_grade="research", per_page=200, page=pag, created_d1="2026-01-01", **p)
        for o in r["results"]:
            n=binomio(o["taxon"]) if o.get("taxon") else None
            if n and n not in vis: vis[n]=o
    ks=list(vis); random.shuffle(ks); return [(k,vis[k]) for k in ks]
for g in ["Plantae","Aves","Insecta","Arachnida","Mammalia","Reptilia","Amphibia","Fungi","Mollusca"]:
    for k,o in add("f", iconic_taxa=g, radius=150, photo_license="cc0,cc-by,cc-by-nc,cc-by-sa,cc-by-nc-sa")[:(110 if g in("Plantae","Insecta","Aves") else 45)]:
        fs=[p for p in o["photos"] if p.get("license_code")]
        if fs: out.append(["foto",g,k,o["observed_on"],fs[0]["url"].replace("square","medium"),o["location"]])
for g in ["Aves","Amphibia","Insecta"]:
    for k,o in add("s", iconic_taxa=g, sounds="true", radius=200)[:(60 if g=="Aves" else 15)]:
        s=[x for x in o["sounds"] if x.get("file_url")]
        if s: out.append(["audio",g,k,o["observed_on"],s[0]["file_url"],o["location"]])
json.dump(out,open(os.path.join(os.path.dirname(__file__),"lista.json"),"w"),ensure_ascii=False,indent=0)
print(len(out))
