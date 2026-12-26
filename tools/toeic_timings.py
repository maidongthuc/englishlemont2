# Step 1: word timings for one ETS 2027 test (GPU, about 4 minutes). Run inside the voice folder with its own Python:
#   .venv/bin/python ../englishlemont2/tools/toeic_timings.py 2 ../englishlemont2/toeic_data/words2.json
import json,os,re,sys,wave,torch,numpy as np
from transformers import pipeline
test,out=sys.argv[1:3]; C=json.load(open(out)) if os.path.exists(out) else {}
m=pipeline('automatic-speech-recognition',model='openai/whisper-large-v3-turbo',device='cuda',dtype=torch.float16)
def words(f,a,b):
  k=f'{os.path.basename(f)}|{a:.2f}|{b:.2f}'
  if k in C: return
  w=wave.open(f);x=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(np.float32)/32768;sr=w.getframerate()
  try: r=m({'raw':x[int(a*sr):int(b*sr)],'sampling_rate':sr},return_timestamps='word',generate_kwargs={'language':'en'})
  except torch.OutOfMemoryError: torch.cuda.empty_cache(); print('OOM',k,flush=True); return
  C[k]=[[c['text'],a+c['timestamp'][0],a+(c['timestamp'][1] or c['timestamp'][0])] for c in r['chunks']]
for p in (1,2,3,4):
  d=json.load(open(f'de/ets2027_test{test}_part{p}_full.json'))
  for x in d['questions'] if p<3 else d['groups']:
    f=x['audio'];w=wave.open(f);dur=w.getnframes()/w.getframerate()
    if p<3: words(f,0,dur)
    else:
      T=x['times']['turns']
      for a,b in zip(T,T[1:]+[x['times']['conv'][1]]): words(f,max(0,a-(1.5 if a==T[0] else .2)),min(dur,b+.2))  # the first turn's time can be late
  json.dump(C,open(out,'w')); print('part',p,len(C),flush=True)
