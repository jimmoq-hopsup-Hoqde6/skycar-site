"""Cuts the drawn cars out of their grey studio background, keeping the shadow under them, for the Skycar garage.

Needs: pip install numpy pillow opencv-python-headless
  python scripts/garage/cut-out-cars.py public/images
Writes quote-car-<type>-side-cut.webp next to each quote-car-<type>-side.webp, in the same frame, and its
"-paint" picture beside it. Prints where the wheels touch the floor and how wide the car is (CARS in garage-scene.tsx).
"""
import sys, pathlib
import cv2, numpy as np
from PIL import Image
# Wheel centres and radii, tyre included, in a 1280 x 720 frame.
WHEELS={'':((284,483,98),(1053,483,99)),'sedan-':((333,448,84),(1010,448,84)),'hatch-':((250,511,102),(1034,511,102)),'ute-':((295,481,102),(1052,481,102)),'van-':((282,567,79),(1058,567,79))}
folder=pathlib.Path(sys.argv[1])
for kind in ('','sedan-','hatch-','ute-','van-'):
    src=folder/f'quote-car-{kind}side.webp'; rgb=Image.open(src).convert('RGB').resize((1280,720),Image.LANCZOS); a=np.asarray(rgb).astype(np.float32)
    paint=np.asarray(Image.open(folder/f'quote-car-{kind}side-paint.webp').convert('RGBA').resize((1280,720)))[:,:,3]>200
    h,w=a.shape[:2]
    # The background is a smooth grey: fit it from the picture's borders, then see what differs from it.
    yy,xx=np.mgrid[0:h,0:w]; X=xx/w-.5; Y=yy/h-.5; edge=np.zeros((h,w),bool); edge[:50]=edge[-50:]=True; edge[:int(h*.6),:10]=edge[:int(h*.6),-10:]=True
    basis=np.stack([np.ones_like(X),X,Y,X*X,Y*Y,X*Y],-1); bg=np.stack([basis@np.linalg.lstsq(basis[edge],a[edge][:,c],rcond=None)[0] for c in range(3)],-1)
    diff=np.abs(a-bg).max(2); lum=a.mean(2)
    gc=np.full((h,w),cv2.GC_PR_BGD,np.uint8); ys,xs=np.where(paint); x0,x1,y0,y1=xs.min(),xs.max(),ys.min(),ys.max()
    solid=cv2.morphologyEx(np.pad(paint.astype(np.uint8),60),cv2.MORPH_CLOSE,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(61,61)))[60:-60,60:-60]
    gc[diff>45]=cv2.GC_PR_FGD; gc[(solid==0)&(diff<14)]=cv2.GC_BGD; gc[paint&~((diff<30)&(yy<y0+(y1-y0)*.35))]=cv2.GC_FGD; gc[(cv2.erode(solid,np.ones((9,9),np.uint8))==1)&(yy<y1-(y1-y0)*.35)]=cv2.GC_FGD
    gc[edge]=cv2.GC_BGD; gc[(xx<x0-35)|(xx>x1+35)]=cv2.GC_BGD
    m1,m2=np.zeros((1,65)),np.zeros((1,65)); cv2.grabCut(np.asarray(rgb)[:,:,::-1].copy(),gc,None,m1,m2,8,cv2.GC_INIT_WITH_MASK)
    m=((gc==1)|(gc==3)).astype(np.uint8)
    n,lab,st,_=cv2.connectedComponentsWithStats(m); m=(lab==1+np.argmax(st[1:,4])).astype(np.uint8)
    inv=1-m; n,lab,st,_=cv2.connectedComponentsWithStats(inv)   # holes are glass or spokes, except the gap under the car
    outer=lab[0,0]
    for k in range(1,n):
        if k!=outer: m[lab==k]=1
    # Below the wheel centres the car is its wheels and whatever hangs above the light gap; the rest there is shadow.
    wheels=sorted(WHEELS[kind]); bgl=bg.mean(2); body=m.copy(); circle=np.zeros((h,w),bool)
    for cx,cy,r in wheels: circle|=(xx-cx)**2+(yy-cy)**2<=r*r
    middle=int(min(cy for _,cy,_ in wheels))
    tint=np.abs((a[:,:,2]-a[:,:,0])-(bg[:,:,2]-bg[:,:,0])); gap=(m==0)|((lum>.52*bgl)&(tint<9)&~paint)
    bottom=np.array([middle+np.argmax(np.append(gap[middle:,x],True)) for x in range(w)])
    left,right=wheels[0][0]+wheels[0][2]+10,wheels[1][0]-wheels[1][2]-10; bottom[left:right]=[np.median(bottom[max(left,x-60):min(right,x+61)]) for x in range(left,right)]   # one even sill between the wheels
    sill=int(np.median(bottom[wheels[0][0]+wheels[0][2]+40:wheels[1][0]-wheels[1][2]-40]))+12
    body[yy>=np.minimum(bottom,sill)[None,:]]=0
    floor=round(np.mean([cy+r for _,cy,r in wheels]))
    body[(yy>middle)&circle]=1; body[floor+1:]=0; body=cv2.morphologyEx(body,cv2.MORPH_OPEN,np.ones((3,3),np.uint8)); n,lab,st,_=cv2.connectedComponentsWithStats(body); body=(lab==1+np.argmax(st[1:,4])).astype(np.uint8)
    # A clean edge: one pixel in, softened, and coloured from inside the car so none of the grey background shows.
    inner=cv2.erode(body,np.ones((3,3),np.uint8),iterations=2); _,near=cv2.distanceTransformWithLabels(1-inner,cv2.DIST_L2,5,labelType=cv2.DIST_LABEL_PIXEL)
    where=np.zeros(near.max()+1,np.int64); where[near[inner==1]]=np.flatnonzero(inner==1); colour=np.where(inner[...,None]==1,a,a.reshape(-1,3)[where[near]])
    alpha=cv2.GaussianBlur(cv2.erode(body,np.ones((3,3),np.uint8)).astype(np.float32),(0,0),.9)
    dark=(1-lum/bgl).clip(0,1); dark[body==1]=0; under=(yy>middle)&(xx>wheels[0][0]-wheels[0][2]*2.4)&(xx<wheels[1][0]+wheels[1][2]*2.4)
    dark=np.where(under,dark,0); lift=((dark-.05)/.95).clip(0,1); solid=np.where((body==0)&(yy>middle)&(yy<=floor)&(xx>wheels[0][0])&(xx<wheels[1][0]),.45,0)   # nothing under a car is bright
    shadow=cv2.GaussianBlur(np.maximum(lift,solid).astype(np.float32),(0,0),3)*.95
    total=alpha+shadow*(1-alpha); rgbout=colour*(alpha/np.maximum(total,1e-4))[...,None]
    Image.fromarray(np.dstack([rgbout,total*255]).round().clip(0,255).astype('uint8'),'RGBA').save(folder/f'quote-car-{kind}side-cut.webp',quality=86,method=6,alpha_quality=90)
    # The matching paint, kept inside the cut car, so none of it colours the garage behind.
    coat=np.asarray(Image.open(folder/f'quote-car-{kind}side-paint.webp').convert('RGBA').resize((1280,720),Image.LANCZOS)).copy(); coat[:,:,3]=(coat[:,:,3]*alpha).round()
    Image.fromarray(coat,'RGBA').save(folder/f'quote-car-{kind}side-cut-paint.webp',quality=86,method=6,alpha_quality=90)
    ys,xs=np.where(body); print(f"{kind or 'suv'}: left {xs.min()}, right {xs.max()}, top {ys.min()}, floor {floor}  (of 1280 x 720)")
