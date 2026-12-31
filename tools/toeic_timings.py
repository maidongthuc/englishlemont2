# Step 1: word timings for one ETS test (GPU, about 4 minutes). Run inside the voice folder with its own Python:
#   .venv/bin/python ../englishlemont2/tools/toeic_timings.py 2 ../englishlemont2/toeic_data/words2.json
#   .venv/bin/python ../englishlemont2/tools/toeic_timings.py 2 ../englishlemont2/toeic_data/2026/words2.json 2026
import difflib,json,os,re,sys,wave,torch,numpy as np
from transformers import pipeline
test,out=sys.argv[1:3]; year=(sys.argv[3:] or ['2027'])[0]; C=json.load(open(out)) if os.path.exists(out) else {}
m=pipeline('automatic-speech-recognition',model='openai/whisper-large-v3-turbo',device='cuda',dtype=torch.float16)
# Word times need only the decoder's cross-attention: keeping the encoder's too takes 2.7 GB for nothing
encoder=m.model.model.encoder; encode=encoder.forward
encoder.forward=lambda *a,**k: encode(*a,**{**k,'output_attentions':False})
tried=set()
def crammed(ws):  # Whisper sometimes gives a run of words one and the same moment
  n=0
  for w in ws:
    n=n+1 if w[2]-w[1]<.02 else 0
    if n>=3: return True
  return False
def hear(x,sr,a,b,split=False):
  try:
    if split: raise torch.OutOfMemoryError
    r=m({'raw':x[int(a*sr):int(b*sr)],'sampling_rate':sr},return_timestamps='word',generate_kwargs={'language':'en'})
    ws=[[c['text'],a+c['timestamp'][0],a+(c['timestamp'][1] or c['timestamp'][0])] for c in r['chunks']]
    if not crammed(ws) or b-a<3: return ws
  except torch.OutOfMemoryError: pass
  # Too much for the GPU, or misheard: cut in two at the quietest moment near the middle
  torch.cuda.empty_cache()
  if b-a<3: raise SystemExit(f'GPU out of memory at {a:.2f}-{b:.2f}')
  t=np.arange(a+(b-a)*.35,a+(b-a)*.65,.02); w=int(.1*sr)
  c=float(min(t,key=lambda q:np.abs(x[int(q*sr)-w:int(q*sr)+w]).mean()))
  return hear(x,sr,a,c)+hear(x,sr,c,b)
norm=lambda s:re.findall('[a-z0-9]+',s.lower().replace("'",''))
def found(text,heard):  # share of the text's words that were heard, in order
  t,h=norm(text),norm(' '.join(w[0] for w in heard if w[2]>w[1])); return sum(m.size for m in difflib.SequenceMatcher(None,t,h,autojunk=False).get_matching_blocks())/max(1,len(t))
def words(f,a,b,text):
  k=f'{os.path.basename(f)}|{a:.2f}|{b:.2f}'
  if k in C and (found(text,C[k])>=.75 and not crammed(C[k]) or k in tried): return
  w=wave.open(f);x=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).reshape(-1,w.getnchannels()).mean(1).astype(np.float32)/32768  # stereo to mono
  sr=w.getframerate();best=C.get(k)
  if not best or crammed(best): best=hear(x,sr,a,b)
  if found(text,best)<.75 and b-a>=3:
    again=hear(x,sr,a,b,True); print('misheard',k,round(found(text,best),2),'->',round(found(text,again),2),flush=True)
    if found(text,again)>found(text,best): best=again
  tried.add(k); C[k]=best
for p in (1,2,3,4):
  f=f'de/ets{year}_test{test}_part{p}_full.json'
  d=json.load(open(f if os.path.exists(f) else f.replace('_full','')))  # ETS 2026 Test 1, Parts 1 to 4, has no "_full" in its name
  for x in d['questions'] if p<3 else d['groups']:
    f=x['audio'];w=wave.open(f);dur=w.getnframes()/w.getframerate()
    if p<3: words(f,0,dur,' '.join(([x['question']] if p==2 else [])+x['options']))
    else:
      T=x['times']['turns']
      for u,a,b in zip(x['turns'],T,T[1:]+[x['times']['conv'][1]]): words(f,max(0,a-(1.5 if a==T[0] else .2)),min(dur,b+.2),re.sub(r'\{[\d,]+:|\}','',u['en']))  # the first turn's time can be late
  json.dump(C,open(out,'w')); print('part',p,len(C),flush=True)
