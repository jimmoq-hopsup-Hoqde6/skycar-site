"""Renders the Skycar garage that stands behind the cars in the Garage.

Needs Blender as a Python module: pip install bpy numpy pillow (tested with bpy 5.2 on Python 3.13).
  python scripts/garage/render-garage.py public/images/garage-scene.webp [width] [samples]
Metres; the car stands at y=0, seen from the front (-y). The wheels touch the floor at 83% of the picture's height
(FLOOR in src/features/garage/garage-scene.tsx) and the frame is 5.9 m wide there.
"""
import bpy, sys, re, math, pathlib, random
import numpy as np
from PIL import Image
out=sys.argv[1]; width=int(sys.argv[2]) if len(sys.argv)>2 else 1500; spp=int(sys.argv[3]) if len(sys.argv)>3 else 256
LOGO=(pathlib.Path(__file__).resolve().parents[2]/"src/domain/brand/logo.mjs").read_text()
MARK=re.search(r'MARK_PATH = "([^"]+)"',LOGO)[1]; WORD=re.search(r'WORD_PATH = "([^"]+)"',LOGO)[1]
IL={k:float(v) for k,v in re.findall(r'(\w+): ([\d.]+)',re.search(r'INLINE = \{([^}]+)',LOGO)[1])}
bpy.ops.wm.read_factory_settings(use_empty=True); S=bpy.context.scene; C=bpy.context.collection
HALF,BACK,FRONT,TOP=3.25,2.3,-10,3.05   # the room: half its width, the back wall, behind the camera, the ceiling

def pbr(name,col,rough,metal=0.,emit=0.,coat=0.):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    col=(col,)*3 if isinstance(col,(int,float)) else col
    b.inputs['Base Color'].default_value=(*col,1); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal; b.inputs['Coat Weight'].default_value=coat
    if emit: b.inputs['Emission Color'].default_value=(1,.985,.96,1); b.inputs['Emission Strength'].default_value=emit
    return m
def box(x0,x1,y0,y1,z0,z1,mat,bev=.004):
    me=bpy.data.meshes.new('b'); v=[(x,y,z) for x in(x0,x1) for y in(y0,y1) for z in(z0,z1)]
    me.from_pydata(v,[],[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]); me.materials.append(mat); o=bpy.data.objects.new('b',me); C.objects.link(o)
    if bev: d=o.modifiers.new('b','BEVEL'); d.width=bev; d.segments=2
    return o
def cyl(loc,r,depth,mat,axis='Y',seg=64,hole=0):
    cu=bpy.data.curves.new('c','CURVE'); cu.dimensions='2D'; cu.fill_mode='BOTH'
    for rad in ([r,hole] if hole else [r]):
        sp=cu.splines.new('POLY'); sp.points.add(seg-1); sp.use_cyclic_u=True
        for k,p in enumerate(sp.points): p.co=(rad*math.cos(2*math.pi*k/seg),rad*math.sin(2*math.pi*k/seg),0,1)
    cu.extrude=depth/2; o=bpy.data.objects.new('c',cu); o.location=loc; o.rotation_euler={'Y':(math.pi/2,0,0),'X':(0,math.pi/2,0),'Z':(0,0,0)}[axis]; cu.materials.append(mat); C.objects.link(o); return o
def outlines(path,n=10):
    tk=re.findall(r'[MLHVQZ]|-?(?:\d+\.?\d*|\.\d+)',path); i=0; x=y=0.; cur=[]; res=[]; cmd=''
    def nx():
        nonlocal i; v=float(tk[i]); i+=1; return v
    while i<len(tk):
        if tk[i].isalpha(): cmd=tk[i]; i+=1
        if cmd=='Z': res.append(cur); cur=[]; continue
        if cmd in 'ML': x=nx(); y=nx(); cur.append((x,y)); cmd='L'
        elif cmd=='H': x=nx(); cur.append((x,y))
        elif cmd=='V': y=nx(); cur.append((x,y))
        elif cmd=='Q':
            a,b=x,y; cx=nx(); cy=nx(); x=nx(); y=nx()
            for k in range(1,n+1): t=k/n; u=1-t; cur.append((u*u*a+2*u*t*cx+t*t*x,u*u*b+2*u*t*cy+t*t*y))
    return res
def sign(wide,z,y,mat,depth):
    s=wide/IL['width']; cu=bpy.data.curves.new('s','CURVE'); cu.dimensions='2D'; cu.fill_mode='BOTH'
    for path,k,dx,dy in ((MARK,IL['markScale'],0,IL['markY']),(WORD,1,IL['wordX'],IL['wordY'])):
        for shape in outlines(path):
            pts=[]
            for px,py in shape:
                q=((px*k+dx-IL['width']/2)*s,-(py*k+dy-IL['height']/2)*s)
                if not pts or math.dist(q,pts[-1])>1e-5: pts.append(q)
            if math.dist(pts[0],pts[-1])<1e-5: pts.pop()
            sp=cu.splines.new('POLY'); sp.points.add(len(pts)-1); sp.use_cyclic_u=True
            for p,(a,b) in zip(sp.points,pts): p.co=(a,b,0,1)
    cu.extrude=depth/2; o=bpy.data.objects.new('s',cu); o.location=(0,y,z); o.rotation_euler=(math.pi/2,0,0); cu.materials.append(mat); C.objects.link(o)

wall=pbr('wall',.15,.62); side=pbr('side',.12,.6); ceil=pbr('ceil',.05,.8); trim=pbr('trim',.30,.32,.9); black=pbr('black',.022,.35,.2,coat=.3)
steel=pbr('steel',.62,.28,1.); door=pbr('door',.055,.3,.4,coat=.4); rubber=pbr('rubber',.035,.62); led=pbr('led',1,.5,emit=13); glow=pbr('glow',1,.5,emit=5.5); line=pbr('line',.62,.35,coat=.3); peg=pbr('peg',.07,.5,.3)
floor=pbr('floor',.14,.17,coat=.5); nt=floor.node_tree; b=nt.nodes['Principled BSDF']   # polished concrete, slightly uneven
nz=nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=1.4; nz.inputs['Detail'].default_value=7; rg=nt.nodes.new('ShaderNodeMapRange'); rg.inputs['To Min'].default_value=.13; rg.inputs['To Max'].default_value=.30
nt.links.new(nz.outputs[0],rg.inputs[0]); nt.links.new(rg.outputs[0],b.inputs['Roughness'])

box(-HALF-.1,HALF+.1,FRONT,BACK+.1,-.1,0,floor,0); box(-HALF-.1,HALF+.1,BACK,BACK+.1,0,TOP,wall,0); box(-HALF-.1,HALF+.1,FRONT,BACK+.1,TOP,TOP+.1,ceil,0); box(-HALF,HALF,FRONT,FRONT+.1,0,TOP,wall,0)
for s in (-1,1): box(min(s*HALF,s*(HALF+.1)),max(s*HALF,s*(HALF+.1)),FRONT,BACK,0,TOP,side,0)
# Wall panels with narrow gaps, and a light strip where wall and ceiling meet.
n=6; w=2*HALF/n
for k in range(n): box(-HALF+k*w+.008,-HALF+(k+1)*w-.008,BACK-.03,BACK,.12,TOP-.09,wall)
box(-HALF,HALF,BACK-.045,BACK,0,.10,trim)
# Ceiling lights: three long tubes running away from the camera, and one across the back.
for x in (-2.1,0,2.1): box(x-.045,x+.045,-6.5,1.55,TOP-.05,TOP-.02,led,0); box(x-.075,x+.075,-6.55,1.6,TOP-.02,TOP,black,0)
# The Skycar sign: a lit logo standing off the wall.
sign(2.35,2.56,BACK-.10,glow,.02); sign(2.41,2.56,BACK-.075,black,.03)
# Left: a rack with four tyres above a row of cabinets. Right: tools on a board above the workbench.
def cabinets(x0,x1):
    box(x0,x1,1.72,BACK-.03,.10,.90,black); box(x0-.02,x1+.02,1.69,BACK-.03,.90,.94,steel); m=round((x1-x0)/.55); d=(x1-x0)/m
    for k in range(m):
        for j,(a,c) in enumerate(((.14,.40),(.42,.64),(.66,.87))): box(x0+k*d+.012,x0+(k+1)*d-.012,1.70,1.73,a,c,door); box(x0+k*d+.10,x0+(k+1)*d-.10,1.675,1.70,c-.045,c-.030,steel,0)
cabinets(-3.2,-1.5); cabinets(1.5,3.2)
for z in (1.62,): 
    box(-3.12,-1.42,1.80,1.84,z-.02,z+.015,steel); box(-3.12,-1.42,2.10,2.14,z-.02,z+.015,steel)
for x in (-3.12,-1.44): box(x-.015,x+.015,1.78,BACK-.03,1.45,1.66,steel)
for k in range(5):   # tyres standing side by side, seen on their tread and a little of their side
    x=-2.93+k*.335; t=cyl((x,1.97,1.62+.33),.33,.225,rubber,'X',96,.215); t.data.bevel_depth=.03; t.data.bevel_resolution=3; t.rotation_euler=(0,math.pi/2,math.radians(24)); r=cyl((x,1.97,1.95),.21,.17,steel,'X',48,.16); r.rotation_euler=t.rotation_euler
    for g in (-.055,0,.055):
        q=cyl((x+g*math.cos(math.radians(24)),1.97+g*math.sin(math.radians(24)),1.95),.361,.006,black,'X',96,.30); q.rotation_euler=t.rotation_euler
box(1.45,3.12,BACK-.06,BACK-.03,1.42,2.50,peg); box(1.43,3.14,BACK-.065,BACK-.03,2.50,2.525,steel); box(1.43,3.14,BACK-.065,BACK-.03,1.395,1.42,steel)
Y=BACK-.085
for k in range(8):   # spanners, smallest to largest
    x=1.60+k*.105; h=.24+.035*k; z=2.36; box(x-.011,x+.011,Y-.01,Y,z-h,z,steel,.002); cyl((x,Y-.005,z),.026+.0015*k,.014,steel,hole=.013); cyl((x,Y-.005,z-h),.028+.0015*k,.014,steel,hole=.014)
for k in range(4):   # screwdrivers
    x=2.52+k*.075; box(x-.016,x+.016,Y-.03,Y,2.22,2.37,black,.006); box(x-.005,x+.005,Y-.015,Y-.005,1.98,2.22,steel,0)
cyl((2.95,Y-.01,2.22),.13,.02,steel,hole=.115); box(2.86,3.04,Y-.03,Y,1.55,1.85,black,.01); box(2.90,3.0,Y-.04,Y,1.85,1.93,steel,.004)
for k in range(3): box(1.62+k*.36,1.90+k*.36,1.9,BACK-.07,1.56,1.72,door); 
box(1.55,2.75,1.88,BACK-.06,1.535,1.56,steel)
box(1.45,3.12,BACK-.10,BACK-.07,2.535,2.555,glow,0); box(-3.12,-1.44,BACK-.06,BACK-.035,2.42,2.44,glow,0)
# Roller door on the left wall and parking lines on the floor.
for k in range(12): box(-HALF,-HALF+.035,-5,.9,.02+k*.21,.02+k*.21+.195,steel if k==0 else trim)
for x in (-2.72,2.72): box(x-.045,x+.045,-1.75,1.55,0,.0015,line,0)
box(-2.72,2.72,1.46,1.55,0,.0015,line,0)

# Soft light on the wall and floor behind the car, so a black car still stands out. The lamps themselves aren't seen.
def lamp(x,y,z,tilt,sx,sy,power):
    l=bpy.data.lights.new('l','AREA'); l.shape='RECTANGLE'; l.size=sx; l.size_y=sy; l.energy=power; o=bpy.data.objects.new('l',l); o.location=(x,y,z); o.rotation_euler=(math.radians(tilt),0,0); o.visible_camera=False; o.visible_glossy=False; C.objects.link(o)
lamp(0,-.2,TOP-.1,38,5.6,.5,95); lamp(0,-3.5,TOP-.1,15,5.5,2,60)

world=bpy.data.worlds.new('w'); S.world=world; world.use_nodes=True; world.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1)
H=1.30; D=9.0; frame=5.9; ratio=2/3
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); C.objects.link(co); S.camera=co; co.location=(0,-D,H); co.rotation_euler=(math.pi/2,0,0)
cam.sensor_width=36; cam.lens=36*D/frame; cam.shift_y=(.83-.5)*ratio-H/frame   # lens shift keeps every upright line upright
S.render.resolution_x=width; S.render.resolution_y=round(width*ratio); S.render.engine='CYCLES'
cy=S.cycles; cy.samples=spp; cy.use_adaptive_sampling=True; cy.adaptive_threshold=.015; cy.use_denoising=True; cy.max_bounces=7; cy.sample_clamp_indirect=4; cy.caustics_reflective=False
S.view_settings.view_transform='AgX'; S.view_settings.look='AgX - Medium High Contrast'; S.view_settings.exposure=.35
S.render.image_settings.file_format='PNG'; S.render.filepath='/tmp/garage-scene.png'
bpy.ops.render.render(write_still=True)
im=np.asarray(Image.open('/tmp/garage-scene.png').convert('RGB')).astype(np.float32); im+=(np.random.default_rng(1).random(im.shape[:2])[...,None]-.5)*1.6   # hides steps in the dark tones
Image.fromarray(im.clip(0,255).astype('uint8')).save(out,quality=82,method=6)
