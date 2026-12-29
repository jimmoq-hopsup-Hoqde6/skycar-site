import { STACK } from "@/components/skycar-logo";
import { MARK_PATH } from "@/domain/brand/logo.mjs";
import { outlines, pointAlong } from "./logo-path";

// The door is a set of photographs of one 3D scene (scripts/opening/render-door.py): the metal logo standing off a dark
// garage door. Each photograph has a single light switched on, so the app can move and mix the real lights live.
const LAYERS = ["room", "metal", "mark", "word", "outline"] as const;
const SHAPES = { tall: { width: 124, height: 270 }, wide: { width: 330, height: 200 } } as const;
type Shape = keyof typeof SHAPES;
const LAMPS = 48;

const VERTEX = `#version 300 es
in vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uSize,uCentre,uArea,uLamp[${LAMPS}];uniform float uGlow[${LAMPS}],uUnit,uSpark,uLit,uWord,uGleam,uRest,uFade,uHead,uHaze,uFlare,uTime;
uniform sampler2D uRoom,uMetal,uMark,uWordLight,uOutline;out vec4 o;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float drift(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(hash(vec2(i,7.)),hash(vec2(i+1.,7.)),f);}
float light(sampler2D s,vec2 uv){float t=pow(texture(s,uv).r,2.4);return t/max(1.-t,.02);}
void main(){
 vec2 px=vec2(gl_FragCoord.x,uSize.y-gl_FragCoord.y),p=(px-uCentre)/uUnit,uv=clamp(p/uArea+.5,.001,.999);
 // Every lamp behind the mark lights the door around itself; together they are the full photograph.
 float all=1e-6,on=0.;for(int i=0;i<${LAMPS};i++){vec2 d=p-uLamp[i];float g=exp(-dot(d,d)/60.)+.0004/(1.+dot(d,d)*.002);all+=g;on+=g*uGlow[i];}
 float lamp=on/all;bool word=p.y>${(38 - STACK.height / 2).toFixed(2)};
 float swept=smoothstep(-6.,12.,uWord-(p.x+${STACK.width / 2}));
 vec2 head=p-uLamp[int(uHead*${LAMPS}.)%${LAMPS}];float near=exp(-dot(head,head)/90.)*uSpark;
 float metal=uRest*.035+(word?swept*.80:uLit*(.56-.0075*(p.x*.55+p.y)))+(word?.10:.34)*near;
 float g=p.x+p.y*.6-uGleam;metal*=1.+.85*exp(-g*g*.012);
 vec3 c=vec3(.88,.95,1.)*light(uRoom,uv)*(.16+.06*uLit);
 c+=vec3(1.,.985,.96)*light(uMetal,uv)*metal;
 // The back-lights light the door, not the front of the metal, so the outline stays clean.
 float behind=1.-.96*smoothstep(.25,.75,texture(uOutline,uv).r);
 c+=vec3(.84,.93,1.)*behind*(light(uMark,uv)*lamp*2.7+light(uWordLight,uv)*swept*1.1);
 // Light rising behind the sign: a glow with slow beams, a thin bright line, and dust drifting through it.
 if(uHaze+uFlare>.002){
  vec2 q=p-vec2(0.,-7.);float r=length(q*vec2(1.,1.25)),turn=atan(q.y,q.x);
  float beams=.45+1.1*drift(turn*5.+20.+uTime*.35)*drift(turn*11.+50.-uTime*.5);
  float glow=exp(-r*r/(380.+900.*uHaze))*.95+exp(-r/34.)*beams*.75;
  float line=exp(-abs(q.y)*(1.5-.6*min(uFlare,1.)))*exp(-abs(q.x)/(7.+34.*uFlare));
  vec2 speck=p*.12+vec2(uTime*.10,uTime*.22),cell=floor(speck),at=fract(speck)-.2-.6*vec2(hash(cell+3.),hash(cell+9.));
  float dust=exp(-dot(at,at)*mix(260.,1500.,hash(cell+5.)))*pow(hash(cell),5.)*exp(-r/38.);
  float plate=.55+light(uRoom,uv)*5.;
  c+=vec3(.86,.94,1.)*behind*(glow*plate*uHaze*.85+dust*uHaze*2.2);
  c+=vec3(.93,.97,1.)*(.25+.75*behind)*line*uFlare*2.4;
 }
 // A little light on the floor line hints at what is behind the door.
 float rise=(uSize.y-px.y)/uUnit,side=(px.x-uSize.x*.5)/uSize.x;c+=vec3(.84,.93,1.)*exp(-rise*1.6)*.35*uLit*exp(-side*side*9.);
 c=1.-exp(-c*1.2);c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031,c));
 o=vec4(c*uFade+(hash(px+.37)-.5)/200.,1.);
}`;

/** What the door shows at one moment. `head` is how far around the logo the light is: 1 is one full turn. */
export type DoorFrame = { head: number; spark: number; lit: number; word: number; gleam: number; rest: number; haze: number; flare: number; time: number };
export type DoorPicture = { draw(frame: DoorFrame): void; dispose(): void };

export const OFF_SCREEN = -400;

/** How bright each lamp behind the mark is: a bright head with a fading trail, until the whole sign is on. */
export function lampGlow({ head, spark, lit }: Pick<DoorFrame, "head" | "spark" | "lit">, count = LAMPS): number[] {
  return Array.from({ length: count }, (_, index) => {
    const distance = head - index / count, behind = distance % 1;
    const moving = behind < 0 ? 2.8 * Math.exp(behind * 45) : (distance >= 1 ? .3 : .14) + 2.8 * Math.exp(-behind * 10) + (head >= 1 ? 2.8 * Math.exp((behind - 1) * 45) : 0);
    return moving * spark * (1 - lit) + lit;
  });
}

function photograph(source: string): Promise<HTMLImageElement> {
  const image = new Image(); image.src = source;
  return image.decode().then(() => image);
}

/** Draws the door on a canvas. Returns null where the phone can't, and the plain logo artwork stays in place. */
export function createDoorPicture(canvas: HTMLCanvasElement, onLost: () => void): DoorPicture | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;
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
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const at = (name: string) => gl.getUniformLocation(program, name);
  const names = { size: at("uSize"), centre: at("uCentre"), area: at("uArea"), unit: at("uUnit"), glow: at("uGlow"), fade: at("uFade"), head: at("uHead"), spark: at("uSpark"), lit: at("uLit"), word: at("uWord"), gleam: at("uGleam"), rest: at("uRest"), haze: at("uHaze"), flare: at("uFlare"), time: at("uTime") };
  const mark = outlines(MARK_PATH, STACK.markScale, STACK.markX - STACK.width / 2, STACK.markY - STACK.height / 2)[0];
  gl.uniform2fv(at("uLamp"), Array.from({ length: LAMPS }, (_, index) => pointAlong(mark, index / LAMPS)).flatMap(point => [point.x, point.y]));
  ["uRoom", "uMetal", "uMark", "uWordLight", "uOutline"].forEach((name, index) => gl.uniform1i(at(name), index));

  let live = true, loaded: Shape | null = null, wanted: Shape | null = null, since = 0;
  async function load(shape: Shape) {
    wanted = shape;
    try {
      const images = await Promise.all(LAYERS.map(layer => photograph(`/images/opening/${shape}-${layer}.webp`)));
      if (!live || !gl || wanted !== shape) return;
      images.forEach((image, index) => {
        gl.activeTexture(gl.TEXTURE0 + index); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image); gl.generateMipmap(gl.TEXTURE_2D);
        for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
      });
      loaded = shape; since ||= performance.now();
    } catch { if (live && !loaded) onLost(); }
  }
  canvas.addEventListener("webglcontextlost", onLost);
  // Full sharpness by default; an older phone that can't keep up gets fewer pixels rather than a jerky light.
  let sharpness = 3, slow = 0, previous = 0;
  return {
    draw(frame) {
      const time = performance.now(), gap = time - previous; previous = time;
      slow = frame.spark > 0 && frame.lit < 1 && gap > 30 && gap < 1000 ? slow + 1 : 0;
      if (slow >= 8 && sharpness > 1) { sharpness = Math.max(1, sharpness - .75); slow = 0; }
      const ratio = Math.min(window.devicePixelRatio || 1, sharpness), width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
      if (!width || !height) return;
      // The invisible stacked logo in the page says where the logo belongs, so picture and text always line up.
      const place = canvas.parentElement?.querySelector("[data-logo-place]")?.getBoundingClientRect(), frameBox = canvas.getBoundingClientRect();
      const unit = (place?.width || canvas.clientWidth * .8) / STACK.width;
      const shape: Shape = canvas.clientWidth / unit > SHAPES.tall.width ? "wide" : "tall";
      if (wanted !== shape) void load(shape);
      if (!loaded) return;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      gl.viewport(0, 0, width, height);
      const x = place ? place.left + place.width / 2 - frameBox.left : canvas.clientWidth / 2, y = place ? place.top + place.height / 2 - frameBox.top : canvas.clientHeight * .4;
      gl.uniform2f(names.size, width, height); gl.uniform2f(names.centre, x * ratio, y * ratio); gl.uniform2f(names.area, SHAPES[loaded].width, SHAPES[loaded].height);
      gl.uniform1f(names.unit, unit * ratio); gl.uniform1fv(names.glow, lampGlow(frame)); gl.uniform1f(names.fade, Math.min(1, (time - since) / 500 + .02));
      for (const key of ["head", "spark", "lit", "word", "gleam", "rest", "haze", "flare", "time"] as const) gl.uniform1f(names[key], frame[key]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() { live = false; canvas.removeEventListener("webglcontextlost", onLost); gl.deleteProgram(program); },
  };
}
