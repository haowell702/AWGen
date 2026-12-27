import * as THREE from '../vendor/three.bundle.js';

// All distances are metres. The scenery sits behind the exported map in its own
// depth pass. It never participates in camera framing or campus ray picking.
function randomSequence(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function noiseField() {
  const random = randomSequence(3419805);
  const data = Uint8Array.from({length: 256 * 256}, () => random() * 256);
  const tex = new THREE.DataTexture(data, 256, 256, THREE.RedFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const common = /* glsl */ `
uniform sampler2D noiseTex;
uniform vec3 zenith, horizon, cloudLight, cloudShade, sunDir;
uniform float clouds, dusk, night, mist, snow, backdrop, mapView;
float noise(vec2 p) {
  vec2 t = fract(p);
  return texture2D(noiseTex,(floor(p)+t*t*(3.-2.*t)+.5)/256.).r;
}
float fbm(vec2 p) {
  const mat2 turn = mat2(1.72,1.17,-1.17,1.72);
  float n = .51*noise(p);
  p = turn*p; n += .26*noise(p);
  p = turn*p; n += .13*noise(p);
  p = turn*p; n += .066*noise(p);
  p = turn*p; n += .034*noise(p);
  return n;
}
float hash(vec2 p) {
  vec3 q = fract(p.xyx*vec3(.1031,.1030,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float air(float dist) {
  float density = .00022 + .00058*mist + .00009*clouds;
  return min(.985, .21 + .77*(1.-exp(-dist*density)) + .30*mist + .25*mapView);
}
vec3 cityTint() {
  return mix(mix(vec3(.42,.49,.54),vec3(.69,.73,.75),snow),vec3(.008,.018,.046),night)
    * mix(vec3(1.),vec3(1.05,.59,.42),dusk) * (1. - mist*.38);
}
`;
const skyVertex = /* glsl */ `
varying vec3 vRay;
void main() {
  vec3 ray = vec3(position.xy / vec2(projectionMatrix[0][0], projectionMatrix[1][1]), -1.);
  vRay = ray * mat3(viewMatrix);
  gl_Position = vec4(position.xy,1.,1.);
}
`;
const skyFragment = common + /* glsl */ `
varying vec3 vRay;
void main() {
  vec3 ray = normalize(vRay);
  float y = ray.y;
  float sh = max(0.,y);
  float gamma = length(ray - sunDir);
  float warm = exp(-gamma*2.);
  vec3 col = mix(horizon,zenith,1.-exp(-sh*7.2));
  col += vec3(1.,.41,.12)*dusk*warm*.71;
  col += mix(vec3(1.,.90,.73),vec3(.42,.65,1.),night)
       * (.19*exp(-gamma*5.)+1.2*exp(-gamma*33.)) * (1.-clouds);
  if (night>.05 && y>0.) {
    vec2 uv = ray.xz/(.34+y)*259.;
    vec2 ip = floor(uv);
    vec2 star = vec2(hash(ip),hash(ip+.76))*.78+.11;
    float glint = 1.-smoothstep(.01,.24,length(fract(uv)-star));
    col += vec3(.88,.92,1.) * glint * step(.995, hash(ip-83.74)) *
           smoothstep(0.,.32,y) * night;
  }
  float sun = 1.-smoothstep(.014+.006*dusk,.016+.006*dusk,gamma);
  if (y > -.045) {
    vec2 p = ray.xz / max(.043,y+.116) * vec2(1.5,1.86);
    p += vec2(27.2,40.37);
    vec2 warp = vec2(noise(p*.83),noise(p*.77+12.9));
    p = p + 1.32*(warp-.5);
    float shape = fbm(p);
    float threshold = mix(.68,.20,clouds);
    float density = smoothstep(threshold-.056,threshold+.135,shape);
    float shade = clamp((shape-fbm(p+sunDir.xz*.22)) * 3.2 + .36
                  + .24*warm + .09*y - .65*(shape-.46),0.,1.);
    vec3 cloud = mix(cloudShade,cloudLight,shade);
    cloud += vec3(1.,.63,.28) * (1.-density)*warm*(.29+dusk*.95)*(1.-night);
    float veil = .37 * smoothstep(.44,.73, fbm(p*vec2(.35,1.75)+26.));
    col = mix(col,cloud,(density+veil*(1.-density))*smoothstep(.018,.137,y)*(.83+.16*clouds));
    col = mix(col,horizon,mist*.5);
    float clearSun = 1. - smoothstep(.36,.79,clouds);
    col = mix(col,mix(vec3(1.46,1.27,1.0),vec3(.88,.96,1.),night),sun*clearSun*(1.-mist));
  }
  if (backdrop > .5) {
    // West and north of Haidian, several haze-separated ridges sit at the horizon.
    vec2 bearing = normalize(ray.xz+1e-7);
    float northwest = smoothstep(-.15,.92,dot(bearing,vec2(-.85,-.5268)));
    float height = y + cameraPosition.y/21800.;
    if (height < .20) {
      for (int i=0; i<3; ++i) {
        float a = float(i);
        float n = fbm(bearing*(6.+a*3.)+a*13.4) + .11*fbm(bearing*85.+a);
        float ridge = (.021+.072*northwest)*(.36+.91*n) - .017*a;
        float edge = 1.-smoothstep(ridge-.0012,ridge+.0012,height);
        float slope = fbm(bearing*66. + height*vec2(33.,-19.)+a*3.);
        vec3 rock = mix(vec3(.092,.165,.255), vec3(.005,.009,.023),night);
        rock = mix(rock, vec3(.21,.113,.185),dusk)*(.8+.4*slope);
        float haze = 1.-smoothstep(-.025,.069,height+.013*a);
        vec3 crest = mix(rock,horizon,clamp(.63-a*.145+.36*mist+.065*warm,0.,1.));
        col = mix(col,mix(crest,horizon,haze*.92),edge);
      }
    }
  }
  if (y<0.) {
    float t = max(0.,cameraPosition.y+.5)/(-y);
    vec2 world = cameraPosition.xz+t*ray.xz;
    vec2 grid = abs(fract(world/180.)-.5)*180.;
    float road = smoothstep(74.,83.,max(grid.x,grid.y));
    float lot = noise(floor(world/180.)*3.31);
    vec3 earth = mix(vec3(.152,.205,.148), vec3(.35,.36,.337),lot);
    earth *= .78+.4*noise(world/19.);
    earth = mix(earth,vec3(.21,.23,.24),road);
    earth = mix(earth,vec3(.74,.80,.85),snow*.8);
    earth *= mix(vec3(1.),vec3(1.,.59,.41),dusk) * (1.-.46*mist);
    earth = mix(earth,vec3(.008,.014,.034) + road*vec3(.36,.18,.055)*(.43+.55*lot),night);
    vec3 land = mix(earth,horizon,air(t));
    col = mix(col,land,smoothstep(.0,.042+cameraPosition.y/14500.,-y)*backdrop);
    vec3 studio = mix(zenith,horizon,.19+.51*exp(y*2.));
    col = mix(col,studio,(1.-backdrop)*smoothstep(.0,.08,-y));
  }
  gl_FragColor = vec4(max(col,vec3(0.)),1.);
  #include <colorspace_fragment>
}
`;
const cityVertex = /* glsl */ `
varying vec3 vPos,vN;
varying float vTint;
void main() {
  vPos = (instanceMatrix*vec4(position,1.)).xyz;
  vN = normal;
  vTint = instanceColor.r;
  gl_Position = projectionMatrix*viewMatrix*vec4(vPos,1.);
}
`;
const cityFragment = common + /* glsl */ `
varying vec3 vPos,vN;
varying float vTint;
void main() {
  float dist = distance(vPos, cameraPosition);
  float side = .53 + .28*dot(vN,sunDir) + .17*max(vN.y,0.);
  float foot = .85+.15*smoothstep(0.,43.,vPos.y);
  vec3 col = cityTint()*side*foot*vTint;
  if (vN.y<.5) {
    vec2 grid = vec2(vPos.x+vPos.z,vPos.y)/vec2(4.7,4.);
    vec2 fw = max(fwidth(grid),vec2(.001));
    vec2 border = abs(fract(grid)-.5);
    vec2 win = 1.-smoothstep(vec2(.3)-.5*fw,vec2(.3)+.5*fw,border);
    float farWindow = smoothstep(.23,1.1,max(fw.x,fw.y));
    float mask = mix(win.x*win.y,.28,farWindow);
    col *= 1.-.23*mask;
    float lit = mix(step(.704,hash(floor(grid))),.065,farWindow);
    col += vec3(1.,.63,.27)*mask*lit*(night+.52*dusk);
  }
  gl_FragColor = vec4(mix(col,horizon,air(dist)),1.);
  #include <colorspace_fragment>
}
`;

function makeCity(uniforms) {
  const rand = randomSequence(116341);
  const blocks = [];
  function block(x, z, w, d, h, y = 0, tint = 1) {
    blocks.push([x, y + h/2 - .5, z, w, h, d, tint]);
  }
  // The axes follow Haidian's street grid. Leave the entire physical map
  // (including its original surrounding streets and title) clear.
  for (let i = -34; i <= 34; i++) {
    for (let j = -34; j <= 34; j++) {
      const x = i * 180 + 90, z = j * 180 + 90;
      const r = Math.hypot(x, z);
      if (r > 6000 || (Math.abs(x) < 745 && z > -750 && z < 835)) continue;
      if (rand() < .16) continue;
      const tall = rand() < .14 && r > 1450;
      const height = tall ? 55 + 92 * rand() : 13 + 43 * rand();
      const n = r > 3500 ? 1 : 2;
      for (let k = 0; k < n; k++) {
        const w = 40 + rand() * 78, d = 18 + rand() * 27;
        const h = height * (.7 + rand() * .38);
        const bx = x + (rand() - .5) * 34;
        const bz = z + (n === 1 ? 0 : k ? 38 : -38);
        block(bx, bz, w, d, h, 0, .8 + rand() * .27);
        if (r < 2400 && rand() > .6) block(bx, bz, w*.36, d*.66, 4, h, .9);
      }
    }
  }

  // Stylised skyline cues only. East is +X, north is -Z. The CBD lies SE,
  // the Olympic Park NE, and the Central Radio & TV Tower to the SW.
  for (let i = 0; i < 70; ++i) {
    const x = 6860 + rand() * 1850, z = 4510 + rand() * 1480;
    const h = 54 + 220 * rand();
    block(x,z,48 + rand()*54,53 + rand()*46,h,0,.76);
  }
  for (let i = 0; i < 23; ++i) {
    const w = 69 + 38 * Math.pow((i-11)/11, 2);
    block(7950, 5050, w, w, 23, i*23, .77);
  }
  for (let i = 0; i < 5; ++i) {
    const x = 3650 + 48*Math.cos(i*1.257), z = -2760 + 48*Math.sin(i*1.257);
    const h = 245 - i*15;
    block(x,z,13,13,h,0,.96);
    block(x,z,32,32,13,h,.82);
    block(x,z,41,41,5,h+13);
  }
  block(-2460, 5930, 32, 32, 269);
  block(-2460, 5930, 69, 69, 36, 206);
  block(-2460, 5930, 10, 10, 130, 269);
  const mat = new THREE.ShaderMaterial({uniforms, vertexShader:cityVertex, fragmentShader:cityFragment});
  const city = new THREE.InstancedMesh(new THREE.BoxGeometry(), mat, blocks.length);
  const matrix = new THREE.Matrix4();
  blocks.forEach(([x,y,z,w,h,d,t], i) => {
    matrix.makeScale(w,h,d).setPosition(x,y,z);
    city.setMatrixAt(i, matrix);
    city.setColorAt(i, new THREE.Color(t,t,t));
  });
  city.name = '北京 · 示意远景';
  city.frustumCulled = false;
  return city;
}

export function createBackdrop() {
  const world = new THREE.Scene();
  const eye = new THREE.PerspectiveCamera(48,1,2,32000);
  const uniforms = {
    noiseTex: {value:noiseField()},
    zenith: {value:new THREE.Color()},
    horizon: {value:new THREE.Color()},
    cloudLight: {value:new THREE.Color()},
    cloudShade: {value:new THREE.Color()},
    sunDir: {value:new THREE.Vector3()},
    dusk: {value:0}, night: {value:0}, clouds: {value:0}, mist: {value:0},
    snow: {value:0}, backdrop: {value:1}, mapView: {value:0},
  };
  const dome = new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms, vertexShader:skyVertex, fragmentShader:skyFragment, depthTest:false, depthWrite:false,
  }));
  dome.name = '天空与西山';
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  const city = makeCity(uniforms);
  world.add(dome, city);

  return {
    set(p) {
      for (const key of ['zenith','horizon','cloudLight','cloudShade']) {
        uniforms[key].value.copy(p[key]);
      }
      for (const key of ['clouds','dusk','night','mist','snow']) uniforms[key].value = p[key];
      uniforms.sunDir.value.copy(p.sunDir);
    },
    showCity(enabled) {
      city.visible = enabled;
      uniforms.backdrop.value = enabled ? 1 : 0;
    },
    draw(renderer, camera) {
      eye.position.copy(camera.position);
      eye.quaternion.copy(camera.quaternion);
      eye.fov = camera.fov;
      eye.aspect = camera.aspect;
      eye.updateProjectionMatrix();
      const down = -camera.getWorldDirection(look).y;
      uniforms.mapView.value = THREE.MathUtils.smoothstep(down, .64, .99);
      renderer.clear();
      renderer.render(world,eye);
      renderer.clearDepth();
    },
  };
}
const look = new THREE.Vector3();
