import { MARK_PATH, STACK, WORD_PATH } from "@/components/skycar-logo";
import { logoField, outlines, pointAlong } from "./logo-field";

const MARGIN = 16;
const VERTEX = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;
// One picture: a dark sectional garage door with the logo standing off it in brushed metal, lit by a light that travels
// around the mark, then by a glow from behind the logo.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize,uCentre,uField;uniform float uUnit,uHead,uSpark,uLit,uWord,uGleam,uHalo,uBreath;uniform vec3 uLight;uniform sampler2D uLogo;uniform vec2 uEdge[EDGES];out vec4 o;
const vec3 ICE=vec3(.42,.87,.97),NAVY=vec3(.045,.10,.17);
// Exact distance to the mark and the direction of its nearest edge, so its cuts stay sharp at any size.
vec3 mark(vec2 p){float best=1e9,sgn=1.;vec2 dir=vec2(0.);for(int i=0;i<EDGES;i++){vec2 a=uEdge[i],b=uEdge[i==EDGES-1?0:i+1],e=b-a,w=p-a,g=w-e*clamp(dot(w,e)/dot(e,e),0.,1.);float d=dot(g,g);if(d<best){best=d;dir=vec2(e.y,-e.x)/length(e);if(d>1e-6&&abs(dot(w,e)/dot(e,e)-.5)>.5)dir=g/sqrt(d);}
bvec3 c=bvec3(p.y>=a.y,p.y<b.y,e.x*w.y>e.y*w.x);if(all(c)||all(not(c)))sgn=-sgn;}return vec3(sgn*sqrt(best),dir);}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec4 field(vec2 p){vec2 c=clamp(p,vec2(-${MARGIN}.+.2),uField-${MARGIN}.-.2);vec4 f=texture(uLogo,(c+${MARGIN}.)/uField);float out_=length(p-c);f.x+=out_;f.w+=out_;return f;}
void main(){
 vec2 px=vec2(gl_FragCoord.x,uSize.y-gl_FragCoord.y);vec2 p=(px-uCentre)/uUnit+vec2(${STACK.width / 2},${STACK.height / 2});
 vec4 f=field(p);vec3 exact=vec3(f.x,0.,0.);if(f.x<3.)exact=mark(p);float m=exact.x,w=f.w,d=min(m,w);
 // The door: wide panels with a soft rolled edge at each joint.
 float H=60.,y=mod(p.y-${STACK.height / 2}+H*.5+1000.*H,H),j=min(y,H-y);float side=y<H*.5?-1.:1.;
 float bend=exp(-j*j*.55)*1.15*side;float rib=.04*sin(y*6.2831/H*6.)+(.5-y/H)*.16;vec3 n=normalize(vec3(0.,bend+rib,1.));
 float brushed=hash(vec2(floor(px.y),floor(px.x/90.)))*.5+hash(vec2(floor(px.y*.5),3.))*.5;
 vec2 q=(px-uCentre)/uSize.y;float fall=exp(-dot(q*vec2(.95,1.25),q*vec2(.95,1.25))*4.2);
 vec3 door=NAVY*(.10+.34*fall)*(.92+.16*brushed)*(1.18-.36*y/H);
 door+=NAVY*max(-n.y,0.)*1.25*(.25+fall);door*=1.-.80*smoothstep(.42,.0,j);
 // Shadow the raised logo casts on the door.
 vec4 sh=field(p-vec2(0.,1.6));door*=1.-.45*smoothstep(2.4,-1.,min(sh.x,sh.w));
 // Travelling light raking over the panels.
 vec3 L=vec3(uLight.xy-p,uLight.z);float r2=dot(L,L);vec3 l=L/sqrt(r2);
 float rake=max(dot(n,l),0.)*260./(260.+r2*3.2);door+=ICE*rake*uSpark*(.16+.05*brushed);
 // Glow from behind the mark and the lettering.
 float hm=exp(-max(m,0.)*.12)*.30+exp(-max(m,0.)*.5)*.16,hw=exp(-max(w,0.)*.30)*.13*smoothstep(-3.,6.,uWord-p.x);
 // A thin dark gap keeps the outline crisp against the glow.
 float gap=smoothstep(.0,1.5,min(m,w*1.6));hm*=gap;hw*=gap;
 float facing=.72+.5*max(-n.y*sign(p.y-22.),0.)+.12*brushed;
 door+=mix(ICE,vec3(.16,.52,.86),.45)*(hm*uHalo+hw*uHalo)*facing*.62;
 vec3 c=door;
 // The logo: a flat polished face with hard, mitred cuts around it.
 float px1=1./uUnit;bool isMark=m<w;float bw=isMark?.78:.42;
 vec2 g=vec2(0.);
 // Four samples per pixel keep the corners of the cut edge clean.
 if(isMark){if(m>-2.)for(int i=0;i<4;i++){vec2 q4=p+px1*vec2(i<2?-.25:.25,(i&1)==0?-.25:.25);vec3 h=mark(q4);vec2 out_=mark(q4+h.yz*.03).x>h.x?h.yz:-h.yz;g+=out_*.25;}}
 else{g=vec2(field(p+vec2(.1,0.)).w-field(p-vec2(.1,0.)).w,field(p+vec2(0.,.1)).w-field(p-vec2(0.,.1)).w);g/=max(length(g),1e-3);}
 float slope=smoothstep(-bw-px1*.6,-bw+px1*.6,d);
 vec3 N=normalize(vec3(g*slope*1.1,1.));
 float top=isMark?0.:41.5,tall=isMark?33.:10.,v=(p.y-top)/tall;
 // Unlit: dark gunmetal, edges just catching the room.
 vec3 metal=mix(vec3(.020,.036,.055),vec3(.035,.06,.085),1.-v)+slope*(vec3(.10,.17,.22)*max(-g.y*.8-g.x*.35,0.)+vec3(.012,.03,.045))+ICE*uBreath*slope*.05;
 float spec=pow(max(dot(normalize(l+vec3(0.,0.,1.)),N),0.),40.);metal+=(vec3(.8,.96,1.)*spec*1.8+ICE*max(dot(N,l),0.)*.45)*uSpark*170./(170.+r2*2.2);
 // Lit: the face mirrors a horizon that leans with the logo; each cut mirrors a different part of the room.
 float across=(p.x-${STACK.width / 2})*.012,sheen=exp(-pow((v-.30+across)*3.4,2.));
 vec3 face=isMark?(mix(vec3(.60,.74,.81),vec3(.26,.52,.66),smoothstep(.2,1.05,v+across*.5))+vec3(.37,.25,.19)*sheen+vec3(.10,.13,.13)*exp(-pow((v-.98+across)*4.5,2.)))*(.975+.05*hash(vec2(floor(px.y),7.))):mix(vec3(1.),vec3(.62,.77,.86),smoothstep(.1,1.,v));
 float key=dot(g,normalize(vec2(-.40,-.92)));
 vec3 cut=key>0.?mix(vec3(.62,.84,.93),vec3(1.),smoothstep(0.,.7,key)):mix(vec3(.40,.68,.80),vec3(.10,.33,.46),smoothstep(0.,.8,-key));
 vec3 lit=mix(face,cut,slope*(isMark?1.:.7));
 // A hairline of light along the ridge where face and cut meet.
 lit+=vec3(.9,1.,1.)*(1.-smoothstep(0.,px1*1.3,abs(d+bw)))*(isMark?.16:.0);
 float on=isMark?uLit:smoothstep(-2.,7.,uWord-p.x);
 lit=-log(1.-min(lit,vec3(.985))*.985)/1.28;
 vec3 logo=mix(metal,lit,on);logo+=vec3(.85,.98,1.)*(1.-on)*on*1.6;
 float gl=p.x+p.y*.55-uGleam;logo+=vec3(.9,1.,1.)*smoothstep(5.,3.2,abs(gl))*(.10+.5*slope)+vec3(1.)*smoothstep(1.1,.6,abs(gl-7.))*(.08+.4*slope);
 c=mix(c,logo,smoothstep(px1*.55,-px1*.55,d));
 // The light itself: a bright head with a trail that follows the edge of the mark.
 float a=atan(f.z,f.y)/6.28318;a=a<0.?a+1.:a;float back=uHead-a;back=back<0.?back+1.:back;float drawn=step(a,uHead+.0005);
 float line=exp(-abs(m)*3.4)+.22*exp(-abs(m)*.75);
 c+=mix(ICE,vec3(1.),exp(-back*16.))*line*(exp(-back*7.)*1.5+.24*drawn*(1.-uLit))*uSpark;
 float r=length(p-uLight.xy);c+=(vec3(1.)*exp(-r*r*.9)*1.5+ICE*(1.5/(1.+r*r*.75)+.20/(1.+r*.35)*exp(-r*.09)))*uSpark;
 c+=ICE*exp(-abs(p.y-uLight.y)*2.4)*exp(-abs(p.x-uLight.x)*.13)*.34*uSpark;
 // Light waiting behind the door shows as a thin line at the floor.
 float floor_=uSize.y-px.y;c+=ICE*exp(-floor_/uUnit*1.5)*(.10+.45*uHalo)*exp(-q.x*q.x*5.);
 c=1.-exp(-c*1.28);c=pow(c,vec3(.92));o=vec4(c+(hash(px+.37)-.5)/170.,1.);
}`;

/** What the door shows at one moment. */
export type DoorFrame = { head: number; spark: number; lit: number; word: number; gleam: number; halo: number; breath: number };
export type DoorPicture = { draw(frame: DoorFrame): void; dispose(): void };

export const OFF_SCREEN = -60;

/** Draws the door on a canvas. Returns null where the phone can't, and the plain logo artwork stays in place. */
export function createDoorPicture(canvas: HTMLCanvasElement, onLost: () => void): DoorPicture | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl || !gl.getExtension("OES_texture_float_linear")) return null;
  const mark = outlines(MARK_PATH, STACK.markScale, STACK.markX, STACK.markY, 14)[0];
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source.replace(/EDGES/g, String(mark.length))); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "a"); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const box = { x: -MARGIN, y: -MARGIN, width: STACK.width + MARGIN * 2, height: STACK.height + MARGIN * 2 };
  const field = logoField(mark, outlines(WORD_PATH, 1, 0, STACK.wordY), box, 6);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, field.width, field.height, 0, gl.RGBA, gl.FLOAT, field.data);
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);

  const at = (name: string) => gl.getUniformLocation(program, name);
  const names = { size: at("uSize"), centre: at("uCentre"), field: at("uField"), unit: at("uUnit"), light: at("uLight"), head: at("uHead"), spark: at("uSpark"), lit: at("uLit"), word: at("uWord"), gleam: at("uGleam"), halo: at("uHalo"), breath: at("uBreath") };
  gl.uniform2fv(at("uEdge"), mark.flatMap(point => [point.x, point.y]));
  canvas.addEventListener("webglcontextlost", onLost);
  // Full sharpness by default; an older phone that can't keep up gets fewer pixels rather than a jerky light.
  let sharpness = 3, slow = 0, previous = 0;
  return {
    draw(frame) {
      const time = performance.now(), gap = time - previous; previous = time;
      slow = frame.spark > 0 && gap > 30 && gap < 1000 ? slow + 1 : 0;
      if (slow >= 8 && sharpness > 1) { sharpness = Math.max(1, sharpness - .75); slow = 0; }
      const ratio = Math.min(window.devicePixelRatio || 1, sharpness), width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
      if (!width || !height) return;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height);
      // The invisible stacked logo in the page says where the logo belongs, so picture and text always line up.
      const place = canvas.parentElement?.querySelector("[data-logo-place]")?.getBoundingClientRect(), frameBox = canvas.getBoundingClientRect();
      const unit = ((place?.width || canvas.clientWidth * .76) / STACK.width) * ratio;
      const x = place ? place.left + place.width / 2 - frameBox.left : canvas.clientWidth / 2, y = place ? place.top + place.height / 2 - frameBox.top : canvas.clientHeight * .4;
      const light = pointAlong(mark, frame.head);
      gl.uniform2f(names.size, width, height); gl.uniform2f(names.centre, x * ratio, y * ratio); gl.uniform2f(names.field, box.width, box.height);
      gl.uniform1f(names.unit, unit); gl.uniform3f(names.light, light.x, light.y, 5);
      for (const key of ["head", "spark", "lit", "word", "gleam", "halo", "breath"] as const) gl.uniform1f(names[key], frame[key]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() { canvas.removeEventListener("webglcontextlost", onLost); gl.deleteProgram(program); },
  };
}
