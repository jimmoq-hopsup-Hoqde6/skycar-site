"""Makes the two Skycar sounds: the opening signature and the garage door.

Everything is calculated here, with no recordings or samples from anyone else, so Skycar owns the result.
Needs numpy and scipy. Writes signature.wav and garage-door.wav to the current folder; then, for each:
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
def knock(modes,d,noise=.3):
    t=T(d); return sum(a*np.sin(2*np.pi*f*t)*np.exp(-t/dc) for f,a,dc in modes)*(1-np.exp(-t/.0015))+noise*bp(rng.standard_normal(len(t)),300,2200)*np.exp(-t/.014)
def door():
    L=3.3; m=np.zeros((2,int(L*SR)))
    add(m,knock([(74,1,.13),(151,.5,.09),(392,.22,.05),(905,.12,.03)],.6),0,-.1,.75)        # latch lets go
    add(m,knock([(520,.3,.03),(1240,.25,.02)],.2,.2),.09,.15,.35)
    s,e=.12,2.02; t=T(e-s); env=np.clip(t/.22,0,1)*np.clip((e-s-t)/.2,0,1)
    f=58*(.72+.28*np.clip(t/.35,0,1))-6*np.clip((t-(e-s-.25))/.25,0,1); ph=2*np.pi*np.cumsum(f)/SR   # belt motor
    mot=lp(sum(np.sin(k*ph+k)*a for k,a in ((1,.7),(2,1),(3,.35),(4,.42),(6,.2),(8,.1))),900)
    add(m,mot*env*(1+.08*np.sin(2*np.pi*11*t)),s,0,.055)
    add(m,bp(rng.standard_normal(len(t)),160,1100)*env*(.8+.2*np.sin(ph/4)),s,0,.13)              # rollers in the track
    k=0; at=.24
    while at<1.92:                                                                                 # panels passing the bend
        g=.40*(.75+.5*rng.random()); q=1+.06*rng.standard_normal()
        add(m,knock([(168*q,.7,.05),(436*q,.5,.035),(1130*q,.28,.018),(2050*q,.06,.01)],.25,.25),at,(-1)**k*.45,g)
        at+=.128 if k>1 else .165; k+=1
    add(m,knock([(66,1,.17),(128,.45,.11),(300,.12,.05)],.7,.12),2.03,0,.5)                       # soft stop
    add(m,note(Fs5,2.4),1.95,.1,.13); add(m,note(B4,2.4),1.95,-.1,.10)                              # and the Shine note comes back
    save('garage-door.wav',room(lp(m,7000),.9,.32,3500),.78,.5)
signature(); door()
