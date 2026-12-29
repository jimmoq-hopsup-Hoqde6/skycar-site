"""Makes the Skycar opening signature sound.

Everything is calculated here, with no recordings or samples from anyone else, so Skycar owns the result.
Needs numpy and scipy. Writes signature.wav to the current folder; then:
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
def voice(f,d,seed,spread=.004,n=5):  # a warm early-digital string: slightly detuned rounded saws, slowly beating
    t=T(d); r=np.random.default_rng(seed); x=np.zeros((2,len(t)))
    for k in range(n):
        ph=2*np.pi*(f*(1+spread*(k/(n-1)-.5)*2)*t+.0012*f*np.sin(2*np.pi*(.3+.17*k)*t+k)/(2*np.pi*(.3+.17*k)))+r.random()*6.28
        s=sum(np.sin(ph*h)/h for h in range(1,1+min(24,int(9000/f)))); p=(k/(n-1)-.5)*1.7
        a=(p+1)*np.pi/4; x[0]+=s*np.cos(a); x[1]+=s*np.sin(a)
    return x/n
def opening_filter(x,cut):  # crossfades between fixed filters, so the tone opens up smoothly like a curtain
    steps=np.geomspace(140,7500,14); pos=np.interp(np.log(cut),np.log(steps),np.arange(14)); out=np.zeros_like(x)
    for i,f in enumerate(steps):
        w=np.clip(1-np.abs(pos-i),0,1)
        if w.any(): out+=np.stack([lp(c,f) for c in x])*w
    return out
E1,E2,B2,E3,Gs3,B3,E4,Fs4,Gs4,B4,Fs5=41.20,82.41,123.47,164.81,207.65,246.94,329.63,369.99,415.30,493.88,739.99
HIT=2.1
def signature():
    m=np.zeros((2,int(7.4*SR)))
    # The swell: starts almost too low to hear, then opens until it fills the room.
    d=HIT-.10; t=T(d); u=t/d; rise=u**1.9*np.clip((d-t)/.07,0,1)
    low=sum(np.tanh(1.6*np.sin(2*np.pi*f*t+.6*np.sin(2*np.pi*.4*t))) *g for f,g in ((E1,.55),(E2,.42)))
    # A phone speaker can't play the lowest notes, so the strings above them carry the same swell.
    add(m,low*(.10*np.clip(t/.25,0,1)*(1-u)+rise),0,0,.50)
    s=sum(voice(f,d,i)*g for i,(f,g) in enumerate(((E2,.8),(B2,.8),(E3,.8),(B3,.62),(E4,.45),(Fs4,.34))))
    s=opening_filter(s,330*(15**(u**1.1)))*(.10*np.clip(t/.3,0,1)+.9*u**1.5)*np.clip((d-t)/.07,0,1)*.42; m[:,:s.shape[1]]+=s
    air=bp(rng.standard_normal(len(t)),1500,8000)*u**5*np.clip((d-t)/.05,0,1); add(m,air,0,-.8*np.cos(2*np.pi*2*u**1.9),.16)  # circles with the light
    for i in range(20):  # sparks of glass that gather as the light speeds up
        at=.3+1.65*(i/20)**.62; f=[B4,Fs5,B4*2,Fs5*2,E4*4,Gs4*4][i%6]; add(m,note(f,.8,1,.35),at,rng.uniform(-.8,.8),.012+.030*(i/20)**2)
    # The arrival: a soft, deep strike and one wide, warm chord.
    t=T(3.2); add(m,np.sin(2*np.pi*(E1*t+.9*(1-np.exp(-t/.05))))*np.exp(-t/.75)*(1-np.exp(-t/.004)),HIT,0,.85)
    t=T(1.6); add(m,np.sin(2*np.pi*(E2*t+.5*(1-np.exp(-t/.03))))*np.exp(-t/.42)*(1-np.exp(-t/.003)),HIT,0,.45)
    d=5.2; t=T(d); s=sum(voice(f,d,20+i)*g for i,(f,g) in enumerate(((E2,.8),(B2,.7),(Gs3,.62),(B3,.55),(Fs4,.42),(B4,.22))))
    s=opening_filter(s,260+3600*np.exp(-t/.85))*(1-np.exp(-t/.018))*(.35+.65*np.exp(-t/1.1))*np.clip((d-t)/3.6,0,1)**1.4*.40
    i=int(HIT*SR); n=min(s.shape[1],m.shape[1]-i); m[:,i:i+n]+=s[:,:n]
    for f,p,g in ((E4,-.3,.30),(B4,.3,.24),(E4*4,0,.05)): add(m,note(f,3.2),HIT,p,g)
    add(m,bp(rng.standard_normal(int(1.8*SR)),3000,9000)*np.exp(-T(1.8)/.45),HIT,0,.035)
    for f,at,p,g,l in [(E4*2,2.50,-.3,.40,3.4),(B4*2,2.90,.05,.38,3.4),(Gs4*2,3.12,.15,.24,3.0),(Fs5*2,3.40,.3,.40,3.8)]:   # Smart. Sim-ple. Shine.
        add(m,note(f,l),at,p,g); add(m,note(f/2,l,1,1.2),at,-p,g*.55)
    for i,f in enumerate((1479.98,1975.53,2959.96,3951.07)): add(m,note(f,1.6,1,.5),3.46+i*.06,-.5+.35*i,.06)
    save('signature.wav',room(m,3.0,.50),.70,2.2)
signature()
