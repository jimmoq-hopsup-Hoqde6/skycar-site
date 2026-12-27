"""Renders the photographs of the opening door: the metal logo standing off a dark garage door.

Each photograph has one light switched on, so the app can move and mix the lights live (door-picture.ts).
Needs Blender as a Python module: pip install bpy numpy pillow (tested with bpy 5.2.6 on Python 3.13).
Run once for each layer (room, key, mark, word, outline) and shape (tall, wide); each takes a few minutes:
  python scripts/opening/render-door.py mark tall public/images/opening
"""
import bpy, sys, re, math, os
import numpy as np
from PIL import Image
import pathlib
LOGO=(pathlib.Path(__file__).resolve().parents[2]/"src/components/skycar-logo.tsx").read_text()
layer, shape, out = sys.argv[1:4]   # room, key, mark, word or outline; tall or wide; output folder
scale, spp = (9.6, 48) if shape=="tall" else (7, 40)   # pixels per logo unit, light samples per pixel
if layer=="key": spp=320   # the metal's fine edges are rendered clean instead of smoothed afterwards
exr=f"/tmp/skycar-{shape}-{layer}.exr"
MARK=re.search(r'MARK_PATH = "([^"]+)"',LOGO)[1]; WORD=re.search(r'WORD_PATH = "([^"]+)"',LOGO)[1]
SW,SH=93.04,51.5; MS=1.44; MX=(SW-40*MS)/2-.5; MY=-1.5; WY=41.5
W,H=(124,270) if shape=='tall' else (330,200)
bpy.ops.wm.read_factory_settings(use_empty=True); S=bpy.context.scene; C=bpy.context.collection
def outlines(path,s,dx,dy,n):
    tk=re.findall(r'[MLHVQZ]|-?(?:\d+\.?\d*|\.\d+)',path); i=0; x=y=0; cur=[]; res=[]; cmd=''
    def nx():
        nonlocal i; v=float(tk[i]); i+=1; return v
    while i<len(tk):
        if tk[i].isalpha(): cmd=tk[i]; i+=1
        if cmd=='Z': res.append(cur); cur=[]; continue
        if cmd in'ML': x=nx();y=nx();cur.append((x,y)); cmd='L'
        elif cmd=='H': x=nx();cur.append((x,y))
        elif cmd=='V': y=nx();cur.append((x,y))
        elif cmd=='Q':
            a,b=x,y; cx=nx();cy=nx();x=nx();y=nx()
            for k in range(1,n+1): t=k/n;u=1-t; cur.append((u*u*a+2*u*t*cx+t*t*x,u*u*b+2*u*t*cy+t*t*y))
    out_=[]
    for c in res:
        c=[(px*s+dx-SW/2, -(py*s+dy-SH/2)) for px,py in c]; d=[c[0]]
        for q in c[1:]:
            if math.dist(q,d[-1])>1e-3: d.append(q)
        if math.dist(d[0],d[-1])<1e-3: d.pop()
        out_.append(d)
    return out_
def solid(name,shapes,z0,z1,bev,mat,inset=0):
    cu=bpy.data.curves.new(name,'CURVE'); cu.dimensions='2D'; cu.fill_mode='BOTH'
    for sh in shapes:
        sp=cu.splines.new('POLY'); sp.points.add(len(sh)-1); sp.use_cyclic_u=True
        for p,(x,y) in zip(sp.points,sh): p.co=(x,y,0,1)
    cu.extrude=(z1-z0)/2-bev; cu.bevel_depth=bev; cu.bevel_resolution=0; cu.offset=-bev-inset
    o=bpy.data.objects.new(name,cu); o.location.z=(z0+z1)/2; C.objects.link(o); cu.materials.append(mat); return o
def pbr(name,col,rough,metal=1.,aniso=0.,emit=None):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*col,1); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal; b.inputs['Anisotropic'].default_value=aniso
    if emit: b.inputs['Emission Color'].default_value=(1,1,1,1); b.inputs['Emission Strength'].default_value=emit
    return m,b
face,fb=pbr('face',(.80,.81,.82),.24); nt=face.node_tree   # satin steel with a very fine horizontal brush
tc=nt.nodes.new('ShaderNodeTexCoord'); mp=nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(.05,9,1); nz=nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=1.; nz.inputs['Detail'].default_value=3; bp=nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.05; bp.inputs['Distance'].default_value=.2
nt.links.new(tc.outputs['Object'],mp.inputs[0]); nt.links.new(mp.outputs[0],nz.inputs['Vector']); nt.links.new(nz.outputs[0],bp.inputs['Height']); nt.links.new(bp.outputs[0],fb.inputs['Normal'])
wallm,_=pbr('wall',(.055,.057,.060),.42,.75)
mark=outlines(MARK,MS,MX,MY,20); word=outlines(WORD,1,0,WY,8)
solid('mark',mark,4.4,8.2,.40,face); solid('word',word,2.8,4.8,.18,face)
# Door: rounded slats with a narrow shadow gap.
pitch=62.; r=[]
for k in range(161):
    u=k/160; r.append((u*pitch*.994, .55*(min(1,math.sin(math.pi*u)*13)**.5)-.55))
OFF=-30.8; prof=[]; n=int(H/pitch)+8
for i in range(-n//2,n//2+1):
    prof+= [(i*pitch+OFF+a, z) for a,z in r]+[(i*pitch+OFF+pitch*.9945,-1.6),(i*pitch+OFF+pitch*.9995,-1.5)]
v=[(sx*W*.9,y+.0,z) for y,z in prof for sx in(-1,1)]; f=[(2*i,2*i+1,2*i+3,2*i+2) for i in range(len(prof)-1)]
me=bpy.data.meshes.new('door'); me.from_pydata(v,[],f); me.materials.append(wallm); o=bpy.data.objects.new('door',me); C.objects.link(o)
for p in me.polygons: p.use_smooth=True
me.update(); bpy.context.view_layer.objects.active=o; o.select_set(True); bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
def area(loc,rot,sx,sy,pw):
    l=bpy.data.lights.new('a','AREA'); l.shape='RECTANGLE'; l.size=sx; l.size_y=sy; l.energy=pw; ob=bpy.data.objects.new('a',l); ob.location=loc; ob.rotation_euler=rot; C.objects.link(ob); return ob
w=bpy.data.worlds.new('w'); S.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(0,0,0,1)
if layer=='room':      # what a dark studio gives: one long softbox above, a weaker one low on the right
    area((-40,150,150),(math.radians(-46),math.radians(-10),0),260,50,170000)
if layer=='key':      # softboxes for the metal only: a bright one high, a fainter wide one, and two edge strips
    o.hide_render=True
    area((-40,44,330),(0,0,math.radians(-14)),150,26,125000); area((0,-35,330),(0,0,0),260,11,88000); area((0,0,330),(0,0,0),330,150,16000)
    area((0,190,40),(math.radians(-85),0,0),300,60,260000); area((-190,20,40),(0,math.radians(-85),0),60,200,160000)
if layer in('mark','word'):   # light strip hidden behind the letters
    em,_=pbr('led',(0,0,0),1,0,emit=26 if layer=='mark' else 20)
    solid('led',mark if layer=='mark' else word,2.0 if layer=='mark' else 1.3,2.5 if layer=='mark' else 1.6,0,em,inset=.75 if layer=='mark' else .28)
cam=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',cam); C.objects.link(co); S.camera=co
D=620; co.location=(0,0,D+8.2); cam.sensor_fit='VERTICAL'; cam.angle=2*math.atan(H/2/D); cam.clip_end=5000
S.render.resolution_x=round(W*scale); S.render.resolution_y=round(H*scale); S.render.resolution_percentage=100
S.render.engine='CYCLES'; cy=S.cycles; cy.samples=spp; cy.use_adaptive_sampling=True; cy.adaptive_threshold=.004 if layer=='key' else .02; cy.use_denoising=layer!='key'; cy.max_bounces=6; cy.caustics_reflective=True; cy.sample_clamp_indirect=6; S.render.threads_mode='AUTO'
S.render.image_settings.file_format='OPEN_EXR'; S.render.image_settings.color_depth='16'; S.render.filepath=exr
if layer=='outline':   # no light at all: only the exact shape of the metal, as transparency
    o.hide_render=True; S.render.film_transparent=True; cy.use_denoising=False; S.render.image_settings.color_mode='RGBA'
bpy.ops.render.render(write_still=True)
# Brightness is squeezed so dark tones keep their detail; the app undoes this (light() in door-picture.ts).
i=bpy.data.images.load(exr); px=np.array(i.pixels[:],dtype=np.float32).reshape(i.size[1],i.size[0],4)[::-1]; a=px[:,:,:3].mean(2)
s=(np.maximum(a,0)/(1+np.maximum(a,0)))**(1/2.4); s+=(np.random.default_rng(1).random(s.shape)-.5)/255*(s>.004)
if layer=='outline': s=px[:,:,3]
os.makedirs(out,exist_ok=True)
Image.fromarray((s.clip(0,1)*255+.5).astype('uint8'),'L').convert('RGB').save(f"{out}/{shape}-{'metal' if layer=='key' else layer}.webp",quality=96,method=6)
