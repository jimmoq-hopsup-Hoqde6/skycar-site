"""Makes the two Skycar sounds: the opening signature and the car starting.

Everything is calculated here, with no recordings or samples from anyone else, so Skycar owns the result.
Needs numpy and scipy. Writes signature.wav and car-start.wav to the current folder; then, for each:
  ffmpeg -i signature.wav -b:a 128k public/sounds/signature.mp3
The note times match BEATS in src/features/opening/timeline.ts.
"""
import wave
import numpy as np
from scipy.signal import butter, sosfilt, fftconvolve
SR=44100; rng=np.random.default_rng(7)
def T(d): return np.arange(int(d*SR))/SR
def bp(x,lo,hi,o=2): return sosfilt(butter(o,[lo,hi],'band',fs=SR,output='sos'),x)
def lp(x,f,o=2): return sosfilt(butter(o,f,'low',fs=SR,output='sos'),x)
def hp(x,f,o=2): return sosfilt(butter(o,f,'high',fs=SR,output='sos'),x)
def add(m,s,at,pan=0.,g=1.):
    i=int(at*SR); n=min(len(s),m.shape[1]-i)
    if n<=0: return
    pan=np.asarray(pan)[:n] if np.ndim(pan) else pan
    a=(pan+1)*np.pi/4; m[0,i:i+n]+=s[:n]*np.cos(a)*g; m[1,i:i+n]+=s[:n]*np.sin(a)*g
def room(m,dec,wet,bright=5000,pre=.018):
    n=int(dec*1.3*SR); t=np.arange(n)/SR; out=m.copy()
    for c in (0,1):
        ir=rng.standard_normal(n)*np.exp(-6.9*t/dec)*np.minimum(1,t/.03); ir=hp(lp(ir,bright),180)
        ir/=np.sqrt((ir**2).sum()); w=fftconvolve(m[c],ir)[:m.shape[1]]; k=int(pre*SR); out[c,k:]+=wet*w[:-k]
    return out
def save(p,m,peak,fade):
    n=int(fade*SR); m[:,-n:]*=np.cos(np.linspace(0,np.pi/2,n))**2
    m=np.tanh(m/np.abs(m).max()*1.1)/np.tanh(1.1)*peak
    w=wave.open(p,'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((m.T*32767).astype('<i2').tobytes()); w.close()
def note(f,d,g=1.,warm=1.):  # felt hammer on glass: soft attack, near-harmonic partials, slow bloom
    t=T(d); x=np.zeros_like(t)
    for r,a,dec in [(1,1,1.5),(2.002,.34,1.0),(3.01,.13,.6),(4.03,.06,.38),(5.42,.035,.2)]:
        for det in (-.0011,.0011): x+=.5*a*np.sin(2*np.pi*f*r*(1+det)*t+r)*np.exp(-t/dec/warm)
    return x*(1-np.exp(-t/.007))*g+ .05*g*bp(rng.standard_normal(len(t)),900,2600)*np.exp(-t/.018)
def pad(freqs,d,at,rel):
    t=T(d); x=sum(np.sin(2*np.pi*f*t*(1+k))+.25*np.sin(4*np.pi*f*t*(1+k)) for f in freqs for k in (-.0014,.0014))
    return x*np.clip(t/at,0,1)**1.5*np.clip((d-t)/rel,0,1)**1.5/len(freqs)/2
E3,E4,Gs4,B4,Fs5=164.81,329.63,415.30,493.88,739.99
def signature():
    m=np.zeros((2,int(6.0*SR)))
    t=T(.9); add(m,np.sin(2*np.pi*(52*t+10*(1-np.exp(-t/.05))*.05*2))*np.exp(-t/.16)*(1-np.exp(-t/.006)),0,0,.5)   # ignition, felt more than heard
    d=1.55; t=T(d); u=t/d; pan=-.85*np.cos(2*np.pi*u)                                                      # the light: a silk shimmer that circles the listener
    air=bp(rng.standard_normal(len(t)),1800,6500)*.10
    sh=sum(np.sin(2*np.pi*f*t+3*np.sin(2*np.pi*.7*t+i))*(.6+.4*np.sin(2*np.pi*(5+i)*t+i*2)) for i,f in enumerate((1318.5,1975.5,2960)))*.045
    add(m,(air+sh)*np.sin(np.pi*u**1.5)**1.6,.05,pan,2.1)
    add(m,pad((E3/2,E3,246.94,Gs4/1),5.6,1.5,3.2),.15,0,.30)
    for f,at,p,g,l in [(E4,1.60,-.25,.62,3.4),(B4,2.05,.0,.56,3.2),(Gs4,2.28,.12,.42,3.0),(Fs5,2.75,.22,.60,3.2)]:   # Smart. Sim-ple. Shine.
        add(m,note(f,l),at,p,g); add(m,note(f/2,l,1,1.2),at,-p,g*.22)
    for i,f in enumerate((1479.98,1975.53,2959.96,3951.07)): add(m,note(f,1.6,1,.5),2.80+i*.055,-.5+.35*i,.07)
    save('signature.wav',room(m,2.6,.55),.72,1.2)
def car_start():
    """A big, smooth engine: a short turn of the starter, it catches, one rev, then a deep idle that fades."""
    L=3.6; m=np.zeros((2,int(L*SR))); n=m.shape[1]; t=np.arange(n)/SR
    catch=.56
    # Starter: the gear whine sags each time the engine pushes back.
    s=T(catch+.10); push=.5+.5*np.cos(2*np.pi*9.5*s); f=(330+70*(1-push))*np.clip(.55+s/.12,0,1)
    ph=2*np.pi*np.cumsum(f)/SR; env=np.clip(s/.02,0,1)*np.clip((catch+.10-s)/.09,0,1)
    whine=sum(np.sin(k*ph+k)/k**1.1 for k in (1,2,3,5,7))*(.55+.45*(1-push))
    chug=lp(rng.standard_normal(len(s)),420)*push**3*5+np.sin(2*np.pi*78*s)*push**3*1.6
    add(m,bp(whine,250,3200)*env,.03,-.1,.16); add(m,chug*env,.03,.1,.22)
    c=T(.12); add(m,(np.sin(2*np.pi*210*c)+.6*np.sin(2*np.pi*940*c))*np.exp(-c/.016),0,-.1,.35)      # key contact
    # Engine speed in rpm: catches, flares, settles.
    rpm=np.interp(t,[0,catch,.72,.98,1.12,1.5,1.95,L],[300,420,1500,2750,2700,1500,860,760])
    rpm=np.convolve(np.pad(rpm,2000,'edge'),np.hanning(4001)/np.hanning(4001).sum(),'valid')[:n]
    fire=np.cumsum(rpm/60*4)/SR; cyl=np.array([1,.80,.93,.72,.98,.86,.76,.91])                           # eight cylinders, each a little different
    x=np.zeros(n); air=np.zeros(n); k0=int(fire[int(catch*SR)])+1
    for k in range(k0,int(fire[-1])):
        i=int(np.searchsorted(fire,k)+rng.normal(0,14)); i=max(0,min(n-1,i)); g=cyl[k%8]*(1+.07*rng.standard_normal())
        x[i]+=g; air[i:i+260]+=(g*rng.standard_normal(260)*np.exp(-np.arange(260)/70))[:n-i]
    k=T(.09); body=sum(a*np.sin(2*np.pi*q*k)*np.exp(-k/d) for q,a,d in ((75,.8,.017),(132,1.,.013),(255,1.05,.010),(430,.9,.007),(780,.55,.0045),(1350,.28,.003)))
    load=np.interp(t,[0,catch,.8,1.1,1.6,2.1,L],[0,.85,1.05,1.,.72,.62,.58])
    e=fftconvolve(x,body)[:n]*(rpm/800)**-.05; e=np.tanh(e*1.05*load)                                    # soft saturation keeps it audible on a phone
    e=lp(hp(e,48),3000)+.24*bp(air,350,3000)*load
    late=int(.007*SR); r=np.concatenate([np.zeros(late),lp(e,1500)[:-late]])
    m[0]+=.62*e+.30*r; m[1]+=.62*e-.0*r+.30*np.roll(r,90)
    m*=np.interp(t,[0,2.15,L],[1,1,0])**1.4
    save('car-start.wav',room(m,.55,.16,3800,.012),.78,.35)
signature(); car_start()
