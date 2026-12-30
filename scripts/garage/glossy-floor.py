"""Glossy floor for the cars in the Garage: white light on nothing, so it sits on the page's black without an edge."""
import numpy as np, sys
from PIL import Image
W,H=1500,1000; y,x=np.mgrid[0:H,0:W]; X=(x/W-.5)*2; Y=y/H
pool=lambda cy,rx,up,down:np.exp(-((np.abs(X)/rx)**2+(np.abs(Y-cy)/np.where(Y<cy,up,down))**2))
a=.30*pool(.87,.56,.10,.062)+.16*pool(.86,.62,.14,.07)+.20*pool(.90,.42,.026,.02)   # the floor's shine, and the lamp above mirrored in it
a+=.15*np.clip(1-np.sqrt((X/.98)**2+((Y-.50)/.42)**2),0,1)**1.4                             # faint glow behind, so a dark car keeps its outline
a*=np.clip((1-np.abs(X))/.12,0,1)*np.clip((1-Y)/.04,0,1)
Image.fromarray(np.dstack([np.full((H,W),222),np.full((H,W),229),np.full((H,W),238),(a.clip(0,1)*255)]).round().astype('uint8'),'RGBA').save(sys.argv[1],quality=85,alpha_quality=100,method=6)
