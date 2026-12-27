import * as THREE from '../vendor/three.bundle.js';
import { createBackdrop } from './skyline.js';

// Colour swatches use sRGB. The shader, lights and interpolations use linear RGB.
export const presets = {
  sunny:  {label:'晴天', control:'云量', value:22, sky:[0x2169b6,0xcee6f4,0xffffff,0x97b5cc], sun:0xffedd4, power:2.38, hemi:1.61},
  cloudy: {label:'阴天', control:'云量', value:83, sky:[0x496b8d,0xc1cfdb,0xe8eff5,0x75869c], sun:0xe6efff, power:.89, hemi:1.85},
  rain:   {label:'雨天', control:'雨量', value:68, sky:[0x2b405a,0x8498af,0x8295ab,0x333f50], sun:0x9eb7d5, power:.53, hemi:1.43},
  snow:   {label:'雪天', control:'雪量', value:66, sky:[0x7088a8,0xdce5f0,0xf4f9ff,0xa5b3c6], sun:0xe0eaff, power:.88, hemi:2.05},
  fog:    {label:'大雾', control:'雾浓度', value:64, sky:[0x8299ac,0xc7d4db,0xffffff,0xa6b6c7], sun:0xfff9e3, power:.67, hemi:1.94},
  sunset: {label:'日落', control:'晚霞', value:84, sky:[0x3e4b88,0xffb67e,0xffba8e,0x94576e], sun:0xffaa62, power:2.3, hemi:1.10},
  night:  {label:'夜景', control:'夜色', value:90, sky:[0x050f27,0x223659,0x40526b,0x101c39], sun:0x8fbbff, power:.46, hemi:.49},
};

function parameters(key, percent) {
  const spec = presets[key];
  const k = percent/100;
  const [zenith,horizon,cloudLight,cloudShade] = spec.sky.map(c=>new THREE.Color(c));
  const lightTint = new THREE.Color(spec.sun);
  const night = key === 'night' ? .78+.22*k : 0;
  const dusk = key === 'sunset' ? .35+.65*k : 0;
  const snow = key === 'snow' ? k : 0;
  const rain = key === 'rain' ? k : 0;
  const clouds = {sunny:k*.72, cloudy:.3+.7*k, rain:.64+.35*k, snow:.67+.22*k,
    fog:.48+.37*k, sunset:.32+.19*k, night:.15}[key];
  const mist = {sunny:.025, cloudy:.12*k, rain:.22+.38*k, snow:.17+.26*k,
    fog:.24+.75*k, sunset:.10, night:.04}[key];
  if (night) {
    zenith.lerp(new THREE.Color(0x445882),.65*(1-k));
    horizon.lerp(new THREE.Color(0x7386ab),.65*(1-k));
  }
  if (dusk) {
    horizon.lerp(new THREE.Color(0xffded1),1-k);
    zenith.lerp(new THREE.Color(0x609cdc),1-k);
  }
  const power = spec.power*(key==='sunny'||key==='cloudy' ? (1.10-.56*k) : 1);
  const hemi = spec.hemi*(night ? 1.45-.65*k : 1);
  const sunDir = new THREE.Vector3(-.746, dusk ? .101 : night ? .146 : .138, -.666).normalize();
  return {zenith,horizon,cloudLight,cloudShade,lightTint,power,hemi,sunDir,night,dusk,
          clouds,mist,snow,rain,fog:key==='fog' ? k : 0, key};
}

// Rain and snow occupy a separate transparent layer. They can keep moving
// without resubmitting the campus' millions of triangles for every drop.
function precipitation(canvas) {
  const context = canvas.getContext('2d');
  const seeds = Array.from({length:1450},(_,i)=>({
    x:Math.random(), y:Math.random(), phase:Math.random()*2*Math.PI,
    speed:.75+Math.random()*.5,
  }));
  let rain=0, snow=0, time=0, prev=0, handle=0, moving=true, low=false;
  let width=1,height=1,down=0;

  function paint() {
    context.clearRect(0,0,width,height);
    if (!(rain || snow)) return;
    const amount = rain || snow;
    const count = Math.min(seeds.length, Math.round(amount * Math.sqrt(width*height) *
      (low ? .52 : 1) * (rain ? 1.12 : .76)));
    const part = (n) => n-Math.floor(n);
    const fall = Math.sqrt(Math.max(.06,1-down*down));
    for (let band=0; band<5; ++band) {
      const size=.42+.145*band;
      context.beginPath();
      for (let i=band; i<count; i+=5) {
        const s = seeds[i];
        const dy = time*s.speed*size*(rain?860:64)*fall;
        const dx = -time*s.speed*size*(rain?117:23) +
                    (snow ? 11*Math.sin(time*.98+s.phase) : 0);
        const x = part(s.x+dx/(width+24))*(width+24)-12;
        const y = part(s.y+dy/(height+42))*(height+42)-21;
        if (rain) {
          context.moveTo(x,y);
          context.lineTo(x-3.7*size, y+25*size*fall);
        } else {
          const r = .24+1.48*size*size;
          context.moveTo(x+r,y);
          context.arc(x,y,r,0,Math.PI*2);
        }
      }
      if (rain) {
        context.lineWidth = .42+.68*size;
        context.strokeStyle = 'rgba(208,230,255,'+(.08+.24*size)+')';
        context.stroke();
      } else {
        context.fillStyle = 'rgba(250,253,255,'+(.32+.58*size)+')';
        context.fill();
      }
    }
  }
  function step(now) {
    handle = 0;
    const dt = prev ? now-prev : 40;
    if (dt >= (low ? 48 : 30)) {
      time += Math.min(.1,dt/1000);
      prev = now;
      paint();
    }
    if (moving && (rain||snow) && !document.hidden) handle = requestAnimationFrame(step);
  }
  function refresh() {
    cancelAnimationFrame(handle);
    prev = 0;
    canvas.hidden = !(rain||snow);
    if (canvas.hidden) return;
    paint();
    if (moving && !document.hidden) handle = requestAnimationFrame(step);
  }
  document.addEventListener('visibilitychange',refresh);
  return {
    resize(isLow) {
      width = canvas.parentElement.clientWidth;
      height = canvas.parentElement.clientHeight;
      low = isLow;
      const ratio = Math.min(window.devicePixelRatio, low ? 1 : 1.5);
      canvas.width = Math.round(width*ratio);
      canvas.height = Math.round(height*ratio);
      context.setTransform(ratio,0,0,ratio,0,0);
      refresh();
    },
    set(p,animate) {
      rain=p.rain; snow=p.snow; moving=animate; refresh();
    },
    look(value) {
      if (Math.abs(down-value)<.001) return;
      down = value;
      if (!moving) paint();
    },
  };
}

// Surface appearance is evaluated from the original GLB vertex colours and
// world-space slopes. No source material or exported geometry is overwritten.
const weatherShader = `
vec3 worldN = inverseTransformDirection(normal, viewMatrix);
float up = smoothstep(.52,.95,worldN.y);
float wet = campusWeather.x;
float snowy = campusWeather.y;
float late = campusWeather.z;
outgoingLight *= 1.-wet*(.13+.19*up);
outgoingLight += vec3(.015,.023,.034)*up*wet;
float snowLayer = min(.96, snowy*1.35)*smoothstep(.36,.95,worldN.y);
outgoingLight = mix(outgoingLight,vec3(.78,.86,.96)*(.72+.28*up),snowLayer);
#ifndef USE_INSTANCING
  if(late>.0 && abs(worldN.y)<.12) {
    // Pick out cool, dark glazing on vertical façades. Anchor lit rooms to
    // the building so their colour never changes as the camera pans.
    vec3 p = cameraPosition - vViewPosition*mat3(viewMatrix);
    float glass = smoothstep(.009,.055,diffuseColor.b-diffuseColor.r)
                * (1.-smoothstep(.18,.43,diffuseColor.g));
    vec3 cell = floor(p/vec3(5.3,3.5,5.3));
    vec3 a = fract(cell*.1031);
    a += dot(a,a.yzx+33.33);
    float room = fract((a.x+a.y)*a.z);
    outgoingLight += vec3(1.,.57,.20)*late*glass*step(.67,room)*.84;
  }
#endif
`;

export function createWeather(renderer,scene,canvas) {
  const sky = createBackdrop();
  const drops = precipitation(canvas);
  const hemi = new THREE.HemisphereLight(0xe2f0ff,0x9a9487,1.6);
  const sun = new THREE.DirectionalLight(0xffefd0,2);
  const fill = new THREE.DirectionalLight(0xc2deff,.47);
  fill.position.set(520,350,590);
  scene.add(hemi,sun,fill,sun.target);
  scene.fog = new THREE.Fog(0xd6e5f0,300,6000);

  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(4096,renderer.capabilities.maxTextureSize));
  Object.assign(sun.shadow.camera,{near:40,far:4100,left:-976,right:976,top:976,bottom:-976});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -.00024;
  sun.shadow.radius = 1.7;
  const fx = {value:new THREE.Vector3()};
  const attached = new WeakSet();
  let low=false, current;
  return {
    prepare(mesh) {
      const material = mesh.material;
      mesh.castShadow = mesh.userData.kind !== 'detail';
      mesh.receiveShadow = true;
      if (attached.has(material)) return;
      attached.add(material);
      // The GLBs use derivative flat shading. A zero-length vertex normal makes
      // the shadow lookup undefined on some D3D drivers, even at zero normal bias.
      if (!mesh.geometry.hasAttribute('normal') && material.flatShading) {
        material.defaultAttributeValues = {normal:[0,1,0]};
      }
      material.onBeforeCompile = shader => {
        shader.uniforms.campusWeather = fx;
        shader.fragmentShader = 'uniform vec3 campusWeather;\n' + shader.fragmentShader.replace(
          '#include <opaque_fragment>',weatherShader + '\n#include <opaque_fragment>');
      };
      material.customProgramCacheKey = () => 'campus-weather-1';
      material.needsUpdate = true;
    },
    set(key, percent, animate, city) {
      const p = parameters(key,percent);
      current = p;
      sky.set(p);
      sky.showCity(city);
      drops.set(p,animate);
      hemi.color.set(p.night ? 0x749bdf : p.dusk ? 0xc5c9fa : 0xe0efff);
      hemi.groundColor.set(p.night ? 0x293656 : p.dusk ? 0xca855f : 0xa39c8d);
      hemi.intensity = p.hemi;
      sun.color.copy(p.lightTint);
      sun.intensity = p.power;
      const oldY = sun.position.y;
      sun.position.set(-960, p.dusk ? 430 : 1330, -857);
      if (oldY!==sun.position.y) renderer.shadowMap.needsUpdate = true;
      fill.intensity = p.night ? .08 : p.dusk ? .29 : .46;
      scene.fog.color.copy(p.horizon);
      fx.value.set(p.rain,p.snow,p.night);
    },
    resize(isLow) {
      if (low!==isLow) {
        low=isLow;
        renderer.shadowMap.enabled = !low;
        renderer.shadowMap.needsUpdate = true;
      }
      drops.resize(low);
    },
    render(camera, controls, draft=false) {
      const dist = controls.getDistance();
      const p = current;
      // Use the target depth for aerial haze. Even the fog preset keeps the
      // map readable at 1.5 km, while receding city blocks lose contrast.
      let near = dist*.68;
      let width = 4800 - p.mist*3560;
      if (p.key==='fog') {
        near = dist*(.58-.52*p.fog);
        width = dist*(1.42-.46*p.fog) + 570*(1-p.fog) + 70;
      } else if (p.key==='rain' || p.key==='snow') {
        near = dist*.58;
        width = 1150+dist*(1.03-p.mist);
      }
      scene.fog.near = near;
      scene.fog.far = near+width;
      if(!draft) drops.look(Math.cos(controls.getPolarAngle()));
      sky.draw(renderer,camera);
      renderer.render(scene,camera);
    },
  };
}
