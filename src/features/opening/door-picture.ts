import { MARK_PATH, STACK, WORD_PATH } from "@/components/skycar-logo";
import { logoField, outlines, pointAlong } from "./logo-field";

const MARGIN = 16;
const VERTEX = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;
// One picture: a dark sectional garage door with the logo standing off it in metal, lit by a light that travels
// around the mark, then by a glow from behind the logo.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize,uCentre,uField;uniform float uUnit,uHead,uSpark,uLit,uWord,uGleam,uHalo,uBreath;uniform vec3 uLight;uniform sampler2D uLogo;out vec4 o;
const vec3 ICE=vec3(.42,.87,.97),NAVY=vec3(.045,.10,.17);
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec4 field(vec2 p){vec2 c=clamp(p,vec2(-${MARGIN}.+.2),uField-${MARGIN}.-.2);vec4 f=texture(uLogo,(c+${MARGIN}.)/uField);float out_=length(p-c);f.x+=out_;f.w+=out_;return f;}
vec3 studio(vec3 r){float top=smoothstep(.15,.75,-r.y),strip=smoothstep(.05,.0,abs(r.y+.32+.12*r.x)-.05);return mix(vec3(.02,.05,.09),vec3(.55,.75,.88),top*.55)+strip*vec3(.75,.93,1.);}
void main(){
 vec2 px=vec2(gl_FragCoord.x,uSize.y-gl_FragCoord.y);vec2 p=(px-uCentre)/uUnit+vec2(${STACK.width / 2},${STACK.height / 2});
 float e=.8/uUnit*1.5;vec4 f=field(p);float m=f.x,w=f.w,d=min(m,w);
 // The door: wide panels with a soft rolled edge at each joint.
 float H=60.,y=mod(p.y-${STACK.height / 2}+H*.5+1000.*H,H),j=min(y,H-y);float side=y<H*.5?-1.:1.;
 float bend=exp(-j*j*.55)*1.15*side;float rib=.04*sin(y*6.2831/H*6.)+(.5-y/H)*.16;vec3 n=normalize(vec3(0.,bend+rib,1.));
 float brushed=hash(vec2(floor(px.y),floor(px.x/90.)))*.5+hash(vec2(floor(px.y*.5),3.))*.5;
 vec2 q=(px-uCentre)/uSize.y;float fall=exp(-dot(q*vec2(.95,1.25),q*vec2(.95,1.25))*4.2);
 vec3 door=NAVY*(.13+.42*fall)*(.92+.16*brushed)*(1.18-.36*y/H);
 door+=NAVY*max(-n.y,0.)*1.25*(.25+fall);door*=1.-.80*smoothstep(.42,.0,j);
 // Shadow the raised logo casts on the door.
 vec4 sh=field(p-vec2(0.,1.6));door*=1.-.45*smoothstep(2.4,-1.,min(sh.x,sh.w));
 // Travelling light raking over the panels.
 vec3 L=vec3(uLight.xy-p,uLight.z);float r2=dot(L,L);vec3 l=L/sqrt(r2);
 float rake=max(dot(n,l),0.)*260./(260.+r2*3.2);door+=ICE*rake*uSpark*(.16+.05*brushed);
 // Glow from behind the mark and the lettering.
 float hm=exp(-max(m,0.)*.16)*.62+exp(-max(m,0.)*.62)*.55,hw=exp(-max(w,0.)*.36)*.26*smoothstep(-3.,6.,uWord-p.x);
 float facing=.72+.5*max(-n.y*sign(p.y-22.),0.)+.12*brushed;
 door+=mix(ICE,vec3(.16,.52,.86),.45)*(hm*uHalo+hw*uHalo)*facing*.62;
 vec3 c=door;
 // The metal logo.
 float bw=m<w?1.35:.62;vec2 g=vec2(m<w?field(p+vec2(.22,0.)).x-field(p-vec2(.22,0.)).x:field(p+vec2(.16,0.)).w-field(p-vec2(.16,0.)).w,m<w?field(p+vec2(0.,.22)).x-field(p-vec2(0.,.22)).x:field(p+vec2(0.,.16)).w-field(p-vec2(0.,.16)).w);
 g/=max(length(g),1e-3);float in_=clamp(-d/bw,0.,1.);float slope=1.-smoothstep(.55,1.,in_);vec3 N=normalize(vec3(g*slope*1.05,1.));
 vec3 R=reflect(vec3((p.x-${STACK.width / 2})*.006,(p.y-${STACK.height / 2})*.010,-1.),N);R.z=abs(R.z);
 vec3 metal=studio(R)*(.20+.36*slope)+vec3(.012,.026,.042);metal+=ICE*uBreath*slope*.22;
 float spec=pow(max(dot(normalize(l+vec3(0.,0.,1.)),N),0.),26.);metal+=(vec3(.8,.96,1.)*spec*1.5+ICE*max(dot(N,l),0.)*.5)*uSpark*170./(170.+r2*2.2);
 float shade=clamp((p.y-(m<w?0.:41.5))/(m<w?33.:10.),0.,1.);
 vec3 lit=m<w?mix(vec3(.80,1.,1.),vec3(.16,.66,.90),shade):mix(vec3(1.),vec3(.70,.84,.92),shade);
 lit=lit*(.97+.10*dot(N,vec3(0.,-.8,.6)))+studio(R)*slope*.38;lit*=1.-.24*slope*max(g.y,0.);lit=-log(1.-min(lit,vec3(.985))*.985)/1.28;
 float on=m<w?uLit:smoothstep(-2.,7.,uWord-p.x);
 vec3 logo=mix(metal,lit,on);logo+=vec3(.85,.98,1.)*(1.-on)*on*2.2;
 float gl=p.x+p.y*.55-uGleam;logo+=vec3(.9,1.,1.)*exp(-gl*gl*.055)*(.20+.55*slope);
 c=mix(c,logo,smoothstep(e*.5,-e*.5,d));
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
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "a"); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const mark = outlines(MARK_PATH, STACK.markScale, STACK.markX, STACK.markY)[0];
  const box = { x: -MARGIN, y: -MARGIN, width: STACK.width + MARGIN * 2, height: STACK.height + MARGIN * 2 };
  const field = logoField(mark, outlines(WORD_PATH, 1, 0, STACK.wordY), box, 4);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, field.width, field.height, 0, gl.RGBA, gl.FLOAT, field.data);
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);

  const at = (name: string) => gl.getUniformLocation(program, name);
  const names = { size: at("uSize"), centre: at("uCentre"), field: at("uField"), unit: at("uUnit"), light: at("uLight"), head: at("uHead"), spark: at("uSpark"), lit: at("uLit"), word: at("uWord"), gleam: at("uGleam"), halo: at("uHalo"), breath: at("uBreath") };
  canvas.addEventListener("webglcontextlost", onLost);
  return {
    draw(frame) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2), width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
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
