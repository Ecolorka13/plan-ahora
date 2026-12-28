import json,os,subprocess,urllib.request,csv,numpy as np,onnxruntime as ort
from concurrent.futures import ThreadPoolExecutor
D=os.path.dirname(os.path.abspath(__file__))
C='c61c2ba5036d73f102cca9b54557184aee7dedab'
N='BirdNET+_V3.0_Global_10K_FP16_BNL'
q=N.replace('+','%2B')
urllib.request.urlretrieve(f'https://media.githubusercontent.com/media/birdnet-team/birdnet-live-app/{C}/assets/models/{q}.onnx','/tmp/m.onnx')
urllib.request.urlretrieve(f'https://raw.githubusercontent.com/birdnet-team/birdnet-live-app/{C}/assets/models/{q}_Labels.csv','/tmp/l.csv')
L=[r['sci_name'] for r in csv.DictReader(open('/tmp/l.csv'),delimiter=';')]
s=ort.InferenceSession('/tmp/m.onnx')
l=[x for x in json.load(open(D+'/lista.json')) if x[0]=='audio']
def baja(x):
    try:
        b=urllib.request.urlopen(urllib.request.Request(x[4],headers={'User-Agent':'PlanAhora/1.0'}),timeout=60).read()
        r=subprocess.run(['ffmpeg','-loglevel','error','-i','pipe:0','-t','45','-ac','1','-ar','32000','-f','f32le','pipe:1'],input=b,capture_output=True).stdout
        return np.frombuffer(r,'f')
    except Exception as e: print(e); return None
out=[]
for x,a in zip(l,ThreadPoolExecutor(6).map(baja,l)):
    if a is None or len(a)<3000: continue
    if len(a)<96000: a=np.pad(a,(0,96000-len(a)))
    v=[]
    for i in range(0,len(a)-96000+1,48000):
        p=s.run(None,{'input':a[None,i:i+96000]})
        p=[y for y in p if y.shape[-1]==len(L)][0][0]
        o=p.argsort()[::-1][:12]; v.append([[L[k],round(float(p[k]),3)] for k in o if p[k]>.03])
    out.append(x[1:4]+[x[5],v])
json.dump(out,open(D+'/audio.json','w'),ensure_ascii=False)
print(len(out))
