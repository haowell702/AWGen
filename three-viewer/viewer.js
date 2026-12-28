import { flightCurve, flightPose, flightDisplay } from './flight.js?v=air1227c';
import { stepper, placementSurfaces } from './controls.js?v=air1227c';
import { cameraRig } from './rig.js?v=campus203017';
import { videoDesk, studioApi } from './movies.js?v=campus203017';
import { pages,local,station,connect,disconnect } from './station.js?v=pages2';
import * as THREE from '../vendor/three.bundle.js';
import { OrbitControls, GLTFLoader } from '../vendor/three.bundle.js';
import { MeshoptDecoder } from '../vendor/meshopt_decoder.js';
import { readSharedFile } from './resources.js?v=air1227c';
import { createWeather, presets } from './weather.js';

const $ = id => {
  const el=document.getElementById(id);
  if(!el){
    const hint=document.getElementById('progressText');
    if(hint)hint.textContent='AWGen 页面文件版本不一致，正在阻止不完整初始化。请强制刷新网页后重试。';
    throw new Error('AWGen 页面与脚本版本不一致，缺少界面元素 '+id+'。请强制刷新网页。');
  }
  return el;
};
const chunked = location.hostname.endsWith('.tunnelmole.net');
const requestedSite = new URLSearchParams(location.search).get('scene');
const site = ['city','forest'].includes(requestedSite) ? requestedSite : 'campus';
const campus = site==='campus', prefix = campus ? '' : site+'-';
const mapVersion=campus?'?v=20261227203017':'';
const sameScene=name=>name===meta.scene||(campus&&(!name||name==='北航 · 学院路校区'));
const siteButton = document.querySelector('[data-site="'+site+'"]');
const siteName = siteButton.title;
if(!campus)$('city').closest('label').firstChild.nodeValue='北京远景与西山轮廓（示意）';
document.title='AWGen · '+siteName;
for (const button of document.querySelectorAll('[data-site]')) {
  button.setAttribute('aria-pressed',String(button===siteButton));
  button.onclick=()=>{
    if(button===siteButton)return;
    if(rig)saveWorkspace();
    const url=new URL(location.href);
    url.searchParams.set('scene',button.dataset.site);
    url.searchParams.delete('shot');
    location.assign(url);
  };
}
if(site!=='campus'){
  $('city').checked=true;
}
if(site==='forest')$('ground').parentElement.lastChild.textContent='贴合地形';
if(pages&&!station)$('detailButton').hidden=true;
if(!campus){
  $('detailButton').hidden=true;
  $('syncWeather').disabled=true;
  $('syncWeather').parentElement.lastChild.textContent='天气插件仅支持学院路场景';
}
const canvas = $('viewer');
canvas.addEventListener('contextmenu',e=>e.preventDefault());
let rig, desk;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(44, 1, .25, 6000);
const renderer = new THREE.WebGLRenderer({canvas, antialias:true, powerPreference:'high-performance'});
renderer.outputColorSpace = THREE.SRGBColorSpace;
const controls = new OrbitControls(camera,canvas);
controls.enableDamping = true;
controls.dampingFactor = .10;
controls.enablePan = false;
controls.minDistance = site==='forest'?3:20;
controls.maxDistance = 3000;
controls.maxPolarAngle = Math.PI*.495;
controls.screenSpacePanning = false;
controls.autoRotateSpeed = .78;
const weather = createWeather(renderer,scene,$('precipitation'));
const campusRoot = new THREE.Group();
campusRoot.name = siteName;
scene.add(campusRoot);
const routeRoot = new THREE.Group();
routeRoot.name = '网页航线预览';
scene.add(routeRoot);
const routeDrafts = [
  {drone:'TD20_01',model:'',scale:1,yaw:0,duration:15,waypoints:[],generated:false,camera:{enabled:true,lens:24}},
  {drone:'TD20_02',model:'',scale:1,yaw:0,duration:15,waypoints:[],generated:false,camera:{enabled:true,lens:24}},
];
let activeRouteIndex=0;
let routeCount=1;
let routePoints=routeDrafts[0].waypoints;
let routeCurve=null;
let routeGenerated=false;
let pickMode = false;

const dronePreviews=[null,null], droneAssetPromises=[null,null];
let dronePreview=null;
let droneModels = [];
const timeline=flightDisplay({drafts:routeDrafts,camera,canvas,schedule,seek:(offset,activate)=>{
  if(activate&&desk&&!desk.isDraft())desk.draft();
  routeDrafts.forEach((d,i)=>{if(d.generated)placePreviewDrone(d.curve,i);});
  rig?.refresh(false);
}});
for(const input of document.querySelectorAll('.xyz input,.waypoint-entry input,#flightAltitude'))stepper(input);


function activeDraft(){return routeDrafts[activeRouteIndex];}
function syncRouteControls(){
  const draft=activeDraft();
  draft.waypoints=routePoints;
  draft.curve=routeCurve;
  draft.generated=routeGenerated;
  draft.drone=$('droneChoice').value;
  draft.model=$('airframeChoice').value;
  draft.scale=$('airframeScale').valueAsNumber||1;
  draft.yaw=$('airframeYaw').valueAsNumber||0;
  draft.duration=$('flightDuration').valueAsNumber||15;
  draft.camera={enabled:$('mountCamera').value==='yes',lens:$('cameraLens').valueAsNumber||24};
}
function selectRouteDraft(index){
  if(index<0||index>1||index===activeRouteIndex)return;
  syncRouteControls();
  showDraft(index);
}
function showDraft(index){
  activeRouteIndex=index;
  const draft=activeDraft();
  routePoints=draft.waypoints;
  routeCurve=draft.curve||null;
  routeGenerated=!!draft.generated;
  dronePreview=dronePreviews[index];
  $('routeTrack').value=String(index);
  $('droneChoice').value=draft.drone;
  if(draft.model)$('airframeChoice').value=draft.model;
  $('airframeScale').value=draft.scale;
  $('airframeYaw').value=draft.yaw;
  $('flightDuration').value=draft.duration;
  $('mountCamera').value=draft.camera.enabled?'yes':'no';
  $('cameraLens').value=draft.camera.lens;
  updateAirframeCard();
  updateOutput();
  renderWaypointList();
  if(routePoints.length)placePreviewDrone(routeCurve,index);
  rig?.refresh();
  schedule();
}

const campusBounds = new THREE.Box3();
const direction = new THREE.Vector3();
const closestCorner = new THREE.Vector3();
const farthestCorner = new THREE.Vector3();
// A 0.2 m near plane at 1550 m gives ~72 cm/depth step on a 24-bit buffer.
// Fit the depth interval to the campus, including the plinth, on every camera move.
function fitDepth() {
  if (campusBounds.isEmpty()) return;
  camera.getWorldDirection(direction);
  for (const axis of ['x', 'y', 'z']) {
    const positive = direction[axis] >= 0;
    closestCorner[axis] = campusBounds[positive ? 'min' : 'max'][axis];
    farthestCorner[axis] = campusBounds[positive ? 'max' : 'min'][axis];
  }
  const front = closestCorner.sub(camera.position).dot(direction);
  const back = farthestCorner.sub(camera.position).dot(direction);
  // With OrbitControls' vertical up vector, downward view rays descend at most
  // 1 + tan(fov/2) metres per metre of forward travel, even above the map.
  const height = Math.max(0, camera.position.y - campusBounds.max.y);
  const safeHeight = height / (1 + Math.tan(camera.fov * Math.PI / 360));
  camera.near = Math.max(0.25, front * 0.83, safeHeight * 0.9);
  camera.far = Math.max(camera.near + 60, back + 60);
  camera.updateProjectionMatrix();
}

const weatherButtons = [...document.querySelectorAll('[data-weather]')];
const views = [...document.querySelectorAll('[data-view]')];
const amounts = Object.fromEntries(Object.entries(presets).map(([k,p])=>[k,p.value]));
let key = 'sunny';
let meta = null;
let detailRoot = null;
let frame = 0, previousTime = 0;
const panKeys=new Set();
const panVelocity=new THREE.Vector3();
let selectedView = 'isometric';
let messageTimer;
$('motion').checked = !matchMedia('(prefers-reduced-motion: reduce)').matches;

function message(text,error=false,delay=2900) {
  clearTimeout(messageTimer);
  $('message').classList.toggle('error',error);
  $('message').textContent = text;
  $('message').hidden = !text;
  if (delay) messageTimer = setTimeout(()=>$('message').hidden=true,delay);
}
function schedule() {
  if (!frame && !document.hidden) frame = requestAnimationFrame(render);
}
function render(now) {
  frame=0;
  const elapsed = Math.min(.06,(now-previousTime)/1000);
  previousTime=now;
  timeline.tick(now);
  if(panKeys.size||panVelocity.lengthSq()>.04){
    const forward=controls.target.clone().sub(camera.position);forward.y=0;
    if(forward.lengthSq()>.000001){
      forward.normalize();
      const right=forward.clone().cross(new THREE.Vector3(0,1,0)).normalize();
      const desired=new THREE.Vector3();
      if(panKeys.has('w'))desired.add(forward);
      if(panKeys.has('s'))desired.sub(forward);
      if(panKeys.has('d'))desired.add(right);
      if(panKeys.has('a'))desired.sub(right);
      const speed=THREE.MathUtils.clamp(controls.getDistance()*.18,3,260);
      if(desired.lengthSq())desired.normalize().multiplyScalar(speed);
      panVelocity.lerp(desired,1-Math.exp(-elapsed*11));
      const shift=panVelocity.clone().multiplyScalar(elapsed);
      camera.position.add(shift);controls.target.add(shift);
      if(!panKeys.size&&panVelocity.lengthSq()<.04)panVelocity.set(0,0,0);
    }
  }
  controls.update(elapsed);
  fitDepth();
  rig?.draw();
  weather.render(camera,controls);
  timeline.draw();
  $('heading').style.transform = 'rotate('+(-controls.getAzimuthalAngle())+'rad)';
  if (controls.autoRotate||panKeys.size||panVelocity.lengthSq()>.04) schedule();
}
controls.addEventListener('change',schedule);
document.addEventListener('visibilitychange',()=>{
  cancelAnimationFrame(frame);
  frame=0;
  schedule();
});
function markView(name) {
  selectedView = name;
  $('mapMode').textContent=({isometric:siteButton.textContent.trim(),top:'正北俯视',north:'北侧视角',south:'南侧视角',skyline:'远眺'})[name] || '自由视角';
  for (const b of views) b.setAttribute('aria-pressed', String(name===b.dataset.view));
}
controls.addEventListener('start',()=>markView(''));
function setAuto(on) {
  controls.autoRotate = on;
  $('autoButton').setAttribute('aria-pressed',String(on));
  $('autoButton').title = on ? '暂停旋转' : '自动旋转';
  if (on) markView('');
  schedule();
}
function setView(name) {
  setAuto(false);
  // Flush damping first, otherwise a previous drag can tilt the top view.
  controls.enableDamping=false;
  controls.update();
  controls.enableDamping=true;
  controls.target.set(0,0,0);
  const aspect = camera.aspect;
  const fit = Math.max(.9, 1.06/aspect);
  camera.fov = name==='top' ? 44 : 50;
  controls.maxDistance = Math.max(3000, 1930*fit);
  if (name==='top') {
    camera.position.set(0,1550*Math.max(1,1.045/aspect),.01);
  } else if (name==='skyline') {
    controls.target.set(0,52,0);
    camera.position.set(348,120,435);
  } else if (name==='north' || name==='south') {
    camera.position.set(0,420,name==='north'?-1340:1340).multiplyScalar(fit);
  } else {
    controls.target.set(0,14,0);
    camera.position.set(520,332,1230).multiplyScalar(fit);
  }
  if(!campus){
    const scale=site==='forest'?.19:.95;
    camera.position.multiplyScalar(scale);
    controls.target.multiplyScalar(scale);
    if(name!=='top'){
      controls.target.y+=site==='forest'?12:40;
      camera.position.y+=site==='forest'?42:230;
    }
  }
  camera.updateProjectionMatrix();
  controls.update();
  camera.updateMatrixWorld(true);
  markView(name);
  schedule();
}
function resize() {
  const width=canvas.clientWidth, height=canvas.clientHeight;
  if (!width || !height) return;
  camera.aspect = width/height;
  camera.updateProjectionMatrix();
  const low = $('quality').value==='1.0';
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, Number($('quality').value)));
  renderer.setSize(width,height,false);
  weather.resize(low);
  if(selectedView==='routes')fitRoutes();
  else if(selectedView)setView(selectedView);
  schedule();
}
new ResizeObserver(resize).observe($('map'));
$('quality').onchange = resize;
canvas.addEventListener('webglcontextlost',e=>{
  e.preventDefault();
  message('显卡连接暂时中断，正在恢复画面…',true,0);
});
canvas.addEventListener('webglcontextrestored',()=>{
  renderer.shadowMap.needsUpdate=true;
  resize();
  message('画面已恢复');
});
for (const b of views) b.onclick = ()=>setView(b.dataset.view);
$('northUp').onclick = ()=>setView('top');
$('autoButton').onclick = ()=>setAuto(!controls.autoRotate);

function adjustWeather() {
  const percent = amounts[key];
  $('weatherName').textContent = presets[key].label;
  $('strength').value=percent;
  $('strength').style.setProperty('--fill',percent+'%');
  $('strength').setAttribute('aria-label',presets[key].control);
  $('strength').setAttribute('aria-valuetext',percent+'%');
  $('rangeName').textContent = presets[key].control;
  $('value').value = percent+'%';
  for (const b of weatherButtons) b.setAttribute('aria-pressed',String(b.dataset.weather===key));
  weather.set(key,percent,$('motion').checked,$('city').checked);
  rig?.refresh();
  schedule();
}
for (const b of weatherButtons) b.onclick = ()=>{
  key = b.dataset.weather;
  adjustWeather();
  message('');
};
$('strength').oninput = e=>{
  amounts[key] = Number(e.currentTarget.value);
  adjustWeather();
};
$('motion').onchange = $('city').onchange = adjustWeather;

// Picking a GLB batch must not recolour its shared material across the map.
function pick(event) {
  const r = canvas.getBoundingClientRect();
  const xy = new THREE.Vector2((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2);
  const ray = new THREE.Raycaster();
  camera.updateMatrixWorld(true);
  ray.setFromCamera(xy,camera);
  const objects = [];
  campusRoot.traverseVisible(obj=>{if (obj.isMesh) objects.push(obj);});
  return ray.intersectObjects(objects,false)[0];
}
let origin;
canvas.addEventListener('pointerdown',e=>{
  if (e.button===0 && e.isPrimary) origin = [e.clientX,e.clientY];
  else origin = null;
});
canvas.addEventListener('pointercancel',()=>origin=null);
canvas.addEventListener('pointerup',e=>{
  if (!origin || e.button!==0 || Math.hypot(e.clientX-origin[0],e.clientY-origin[1])>=4) return;
  origin=null;
  if(rig?.handleMapClick(e)) return;
  if (pickMode) {
    const rect=canvas.getBoundingClientRect();
    const ndc=new THREE.Vector2((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
    const ray=new THREE.Raycaster();
    camera.updateMatrixWorld(true);
    ray.setFromCamera(ndc,camera);
    const plane=new THREE.Plane(new THREE.Vector3(0,1,0),0);
    const hit=ray.ray.intersectPlane(plane,new THREE.Vector3());
    if (!hit) {flightStatus('这个位置无法投射到场景范围，请切换到俯视视角。',true);return;}
    if (hit.x<campusBounds.min.x || hit.x>campusBounds.max.x || hit.z<campusBounds.min.z || hit.z>campusBounds.max.z) {
      flightStatus('请在场景地图范围内添加航点。',true);return;
    }
    const altitude=$('flightAltitude').valueAsNumber;
    if (!Number.isFinite(altitude)) {flightStatus('请先填写有效的默认高度 Z。',true);return;}
    const point={x:hit.x,y:-hit.z,z:altitude+meta.ground(hit.x,hit.z)};
    $('pointX').value=point.x.toFixed(2);$('pointY').value=point.y.toFixed(2);$('pointZ').value=point.z.toFixed(2);
    addRoutePoint(point);
    flightStatus("");
    return;
  }
  const hit = pick(e);
  if (hit) {
    const p = hit.point;
    const kind = {trees:'树木',plants:'绿化与设施',detail:'近景细节'}[hit.object.userData.kind] || siteName;
    message(kind+'　X '+p.x.toFixed(1)+'　Y '+(-p.z).toFixed(1)+'　Z '+p.y.toFixed(1)+' m');
  }
});
canvas.addEventListener('dblclick',e=>{
  if(pickMode || rig?.picking()) return;
  const hit = pick(e);
  if (!hit) return;
  const offset = camera.position.clone().sub(controls.target);
  controls.target.copy(hit.point);
  controls.target.y = Math.max(0,controls.target.y);
  camera.position.copy(controls.target).add(offset);
  controls.update();
  markView('');
  schedule();
});

const toMapPosition = p => new THREE.Vector3(Number(p.x),Number(p.z),-Number(p.y));
function flightStatus(text,error=false) {
  $('flightStatus').textContent=error?text:'';
  $('flightStatus').classList.toggle('error',error);
  if(error)message(text,true);
}
function clearRoutePreview(index=activeRouteIndex) {
  timeline.pause();
  routeDrafts[index].curve=null;
  if(index===activeRouteIndex)routeCurve=null;
  schedule();
}
function invalidateRoute() {
  routeGenerated=false;
  activeDraft().generated=false;
  clearRoutePreview();
  updateOutput();
  if(dronePreview) dronePreview.visible=!!routePoints.length;
  if(routePoints.length)placePreviewDrone();
  schedule();
  rig?.refresh();
  flightStatus('');
}
function renderWaypointList() {
  const list=$('waypointList');
  list.replaceChildren();
  if (!routePoints.length) {
    const empty=document.createElement('p');
    empty.textContent='还没有航点';
    list.append(empty);
    return;
  }
  routePoints.forEach((point,index)=>{
    const row=document.createElement('div');
    row.className='waypoint-row';
    const label=document.createElement('b');
    label.textContent=String(index+1).padStart(2,'0');
    row.append(label);
    for (const axis of ['x','y','z']) {
      const input=document.createElement('input');
      input.type='number'; input.step='0.1'; input.value=String(+Number(point[axis]).toFixed(5));
      input.setAttribute('aria-label',`航点 ${index+1} ${axis.toUpperCase()}`);
      input.oninput=()=>{
        routePoints[index][axis]=input.valueAsNumber; invalidateRoute();
      };
      row.append(input);stepper(input);
    }
    const remove=document.createElement('button');
    remove.type='button'; remove.textContent='×'; remove.title=`删除第 ${index+1} 个航点`;
    remove.onclick=()=>{routePoints.splice(index,1);renderWaypointList();invalidateRoute();};
    row.append(remove);
    list.append(row);
  });
}
function addRoutePoint(point) {
  if(routePoints.length>=100 || !Object.values(point).every(Number.isFinite)) {flightStatus('请输入有效坐标，最多 100 个航点。',true);return;}
  routePoints.push({x:Number(point.x),y:Number(point.y),z:Number(point.z)});
  renderWaypointList();
  invalidateRoute();
  placePreviewDrone();
}
function setPickMode(on) {
  pickMode=on;
  canvas.classList.toggle('picking',on);
  $('placeDrone').setAttribute('aria-pressed',String(on));
  $('placeDrone').textContent=on?'完成地图点选':'地图选点';
  if (on) {
    rig?.stopPick();canvas.classList.add('picking');
    setView('top');$('hint').textContent='点击地图添加航点 · Esc 结束';
    flightStatus('');
  } else {
    $('hint').textContent='左键旋转　W A S D 平移　滚轮缩放　双击聚焦';
    flightStatus("");
  }
}
function removeDronePreview(index=activeRouteIndex) {
  const preview=dronePreviews[index];
  if(!preview)return;
  routeRoot.remove(preview);
  preview.traverse(obj=>{
    if(!obj.isMesh)return;
    obj.geometry?.dispose();
    for(const material of Array.isArray(obj.material)?obj.material:[obj.material]){
      if(!material)continue;
      for(const value of Object.values(material))if(value?.isTexture)value.dispose();
      material.dispose();
    }
  });
  dronePreviews[index]=null;
  droneAssetPromises[index]=null;
  if(index===activeRouteIndex)dronePreview=null;
}
function ensureDronePreview(index=activeRouteIndex) {
  const draft=routeDrafts[index];
  if (dronePreviews[index]) return Promise.resolve(dronePreviews[index]);
  if (droneAssetPromises[index]) return droneAssetPromises[index];
  const preview=new THREE.Group();
  preview.name='航线无人机预览 '+(index+1);
  preview.userData.drone=draft.drone;

  routeRoot.add(preview);
  dronePreviews[index]=preview;
  if(index===activeRouteIndex)dronePreview=preview;
  const model=droneModels.find(item=>item.id===draft.model);
  const source=model?.file||('air-'+draft.drone.slice(-2)+'.glb');
  droneAssetPromises[index]=loadModel(source).then(gltf=>{
    if(preview!==dronePreviews[index])return;

    gltf.scene.traverse(obj=>{if(obj.isMesh){obj.castShadow=true;obj.receiveShadow=true;}});
    const extent=new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
    gltf.scene.scale.multiplyScalar((draft.scale||1)*2.5/Math.max(extent.x,extent.y,extent.z,1e-6));
    const bounds=new THREE.Box3().setFromObject(gltf.scene);
    if(!bounds.isEmpty())gltf.scene.position.sub(bounds.getCenter(new THREE.Vector3()));
    preview.add(gltf.scene);
    preview.userData.halfSize=bounds.getSize(new THREE.Vector3()).multiplyScalar(.5);

    rig?.refresh(false);
    schedule();
    return preview;
  }).catch(()=>{
    if(index===activeRouteIndex)flightStatus('无人机模型文件未载入，仍显示位置标记。',true);
    return preview;
  });
  return droneAssetPromises[index];
}
function placePreviewDrone(curve=null,index=activeRouteIndex) {
  const draft=routeDrafts[index],points=draft.waypoints;
  if (!points.length || !Object.values(points[0]).every(Number.isFinite)) {if(dronePreviews[index])dronePreviews[index].visible=false;return;}
  ensureDronePreview(index);
  const preview=dronePreviews[index];
  if(!preview)return;
  preview.visible=true;
  const pose=flightPose(draft,timeline.frame());
  preview.position.copy(pose.position);
  preview.quaternion.copy(pose.rotation);
  preview.rotateY((draft.yaw||0)*Math.PI/180);
  schedule();
}
function routePoseFor(id,offset=timeline.frame()){
  const i=routeDrafts.findIndex(d=>d.drone===id&&d.generated);
  if(i<0)return null;
  const d=routeDrafts[i],angle=(d.yaw||0)*Math.PI/180;
  const size=dronePreviews[i]?.userData.halfSize;
  const nose=size?Math.abs(size.x*Math.cos(angle))+Math.abs(size.z*Math.sin(angle)):1.25*d.scale;
  return {...flightPose(d,offset),nose:nose+.05};
}
async function generateRoute() {
  if (routePoints.length<2) {
    flightStatus('请先添加至少两个航点。',true);
    return;
  }
  if(!routePoints.every(p=>Object.values(p).every(Number.isFinite)&&Math.abs(p.x)<=2000&&Math.abs(p.y)<=2000&&p.z>=-100&&p.z<=1000)){
    flightStatus('请检查每个航点坐标是否完整有效。',true);return;
  }
  const points=routePoints.map(toMapPosition);
  if(points.some((p,i)=>i && p.distanceTo(points[i-1])<.01)){flightStatus('相邻的航点不能重合。',true);return;}
  syncRouteControls();
  if(routeCount===2&&routeDrafts[0].drone===routeDrafts[1].drone){
    flightStatus('两架无人机需要不同编号。',true);return;
  }
  for(const id of ['airframeScale','airframeYaw','flightDuration','cameraLens']){
    if(!$(id).value || !$(id).reportValidity()){flightStatus('请检查机型、时长与焦距参数。',true);return;}
  }
  setPickMode(false);
  timeline.reset();
  buildCurve(activeRouteIndex,points);
  fitRoutes();
  $('useRoute').checked=true;
  updateOutput();
  rig?.refresh();
  flightStatus('');
  await submitRouteProposal();
}
function buildCurve(index,points){
  const curve=flightCurve(points);
  clearRoutePreview(index);
  routeDrafts[index].curve=curve;
  routeDrafts[index].generated=true;
  if(index===activeRouteIndex){routeCurve=curve;routeGenerated=true;}
  placePreviewDrone(curve,index);
  schedule();
}
function getRoute(){
  return getRoutes()[0]||null;
}
function getRoutes(){
  return $('useRoute').checked ? generatedRoutes() : [];
}
function generatedRoutes(){
  return routeDrafts.filter(d=>d.generated).map(d=>({
    drone:d.drone,model:d.model,scale:d.scale,yaw:d.yaw,
    waypoints:d.waypoints.map(p=>[p.x,p.y,p.z]),duration:d.duration,camera:d.camera,
  }));
}
function fitRoutes(){
  const points=routeDrafts.flatMap(d=>d.waypoints.filter(p=>Object.values(p).every(Number.isFinite)).map(toMapPosition));
  if(!points.length)return;
  rig?.stopPick();setPickMode(false);setAuto(false);
  if(rig)points.push(...rig.mapExtent());
  const bounds=new THREE.Box3().setFromPoints(points);
  const center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
  const distance=Math.max(30,Math.max(size.x/camera.aspect,size.z+size.y*.4)*.75/Math.tan(22*Math.PI/180)+size.y);
  controls.enableDamping=false;
  controls.update();
  controls.target.copy(center);
  camera.fov=44;
  controls.maxDistance=Math.max(controls.maxDistance,distance);
  camera.position.copy(center).add(new THREE.Vector3(0,distance,.001));
  camera.updateProjectionMatrix();
  controls.update();
  controls.enableDamping=true;
  markView('routes');$('mapMode').textContent='航线俯视';
  schedule();
}
$('fitRoutes').onclick=fitRoutes;
function updateOutput(){
  $('fitRoutes').disabled=!routeDrafts.some(d=>d.waypoints.length);

  timeline.rebuild();
  $('routeTrack').style.setProperty('--track',activeRouteIndex?'#ff7a18':'#0094ff');
  const routes=generatedRoutes();
  const select=$('outputCamera'),current=select.value;
  select.replaceChildren(new Option('场景相机','ground'));
  if(!routes.length)$('useRoute').checked=false;
  $('useRoute').disabled=!routes.length;
  for(const [i,d] of routeDrafts.entries()){
    $('routeTrack').options[i].textContent='航线 '+(i+1)+' · '+d.drone;
    if(d.generated&&d.camera.enabled&&$('useRoute').checked)
      select.add(new Option('航线 '+(i+1)+' · '+d.drone+' 机载 · '+d.camera.lens+' mm',d.drone));
  }
  if([...select.options].some(o=>o.value===current))select.value=current;
  $('syncProposal').disabled=!canEdit||syncing||!(routes.length||$('syncGround').checked||$('syncWeather').checked);
}
function populateDroneChoices() {
  const select=$('droneChoice');
  if (select.options.length) return;
  for (let i=1;i<=20;i++) {
    const option=document.createElement('option');
    option.value=`TD20_${String(i).padStart(2,'0')}`;
    option.textContent=`TD20_${String(i).padStart(2,'0')}`;
    select.append(option);
  }
}
async function loadDroneModels() {
  const response=await fetch('drone-models.json',{cache:'no-store'});
  if(!response.ok)throw new Error('无人机库读取失败');
  droneModels=await response.json();
  const select=$('airframeChoice');select.replaceChildren();
  for(const item of droneModels)select.add(new Option(`${item.category} · ${item.name}`,item.id));
  for(const draft of routeDrafts)draft.model=droneModels[0]?.id||'';
  showDraft(0);
  $('modelCount').textContent=`${droneModels.length} 款模型`;
  updateAirframeCard();
}
function updateAirframeCard() {
  const item=droneModels.find(model=>model.id===$('airframeChoice').value);
  if(!item)return;
  $('airframeName').textContent=item.name;
  $('airframeCategory').textContent=item.category;
  $('airframeName').title=item.name+' · '+item.license;
  const image=$('airframeThumb');
  image.hidden=!item.thumbnail;
  if(item.thumbnail)image.src=item.thumbnail;
}
function refreshAirframePreview() {
  updateAirframeCard();
  syncRouteControls();
  updateOutput();
  removeDronePreview(activeRouteIndex);
  if(routePoints.length)placePreviewDrone(routeCurve,activeRouteIndex);
  rig?.refresh();
}
let canEdit=false,syncing=false, loadedId='', loadedData='', queue=[];
function rememberProposal(id,routes){
  loadedId=id;
  loadedData=JSON.stringify(routes);
}
async function submitRouteProposal() {
  const routes=generatedRoutes();
  if(!routes.length)return;
  if(pages){
    saveWorkspace();
    if(!canEdit){
      flightStatus('轨迹已生成，保留在本标签页。连接工作站后可同步。');
      return;
    }
  }
  try {
    const data=await studioApi('/routes',{title:routes.length===2?'双机航线 · '+new Date().toLocaleString():'无人机航线 · '+new Date().toLocaleString(),
      scene:meta?.scene||'',frame:Number($('frame').value)||1,routes,output_camera:$('outputCamera').value});
    rememberProposal(data.id,routes);
    $('routeQueueNote').textContent='航线已提交到工作站本机，请在输出面板刷新队列。编号 '+data.id.slice(0,8);
    if(local)await refreshRouteQueue(data.id);
    const receipt=routes.length+' 条航线已保存到工作站 · '+data.id.slice(0,8);
    flightStatus(receipt);message(receipt,false,5000);
  } catch(error) {
    const reason=error.name==='TimeoutError'?'提交超时，请检查本机分享服务。':error instanceof TypeError?'无法连接工作站本机服务，请确认 AWGen 正在运行。':error.message;
    flightStatus(reason,true);
  }
}

async function refreshRouteQueue(preferred='') {
  if(pages&&!canEdit){
    $('routeProposal').replaceChildren(new Option('尚未连接工作站',''));
    $('loadProposal').disabled=true;
    return;
  }
  try {
    const data=await studioApi('/routes');
    const select=$('routeProposal'),previous=preferred||select.value;
    queue=(data.routes||[]).filter(p=>sameScene(p.scene||p.payload?.scene));
    select.replaceChildren();
    for(const proposal of queue){
      const status=proposal.status==='pending'?'待同步':'已同步';
      select.add(new Option(`${status} · ${proposal.route_count} 架无人机 · ${proposal.title}`,proposal.id));
    }
    if(previous&&[...select.options].some(option=>option.value===previous))select.value=previous;
    if(!select.options.length)select.add(new Option('工作站队列为空',''));
    $('loadProposal').disabled=!select.value;
    $('routeQueueNote').textContent='';
    updateOutput();
  } catch(error) {
    $('loadProposal').disabled=true;
    $('routeQueueNote').textContent='无法读取本机航线队列：'+error.message;
  }
}

$('invitePanel').hidden=!local;
$('stationPanel').hidden=!pages;
if(pages){
  const input=$('stationLink');
  $('disconnectStation').hidden=!station;
  if(station)$('connectStation').textContent='重新连接';
  function refreshStation(){
    if(rig)saveWorkspace();
    history.replaceState(null,'',location.pathname+location.search+'#output');
    location.reload();
  }
  $('connectStation').onclick=()=>{
    try{
      if(input.value.trim()||!station)connect(input.value);
      input.value='';
      refreshStation();
    }catch(error){$('stationNote').textContent=error.message;}
  };
  input.onkeydown=e=>{if(e.key==='Enter')$('connectStation').click();};
  $('disconnectStation').onclick=()=>{disconnect();refreshStation();};
}
window.addEventListener('pagehide',()=>{if(rig&&$('cameraInspector').dataset.ready)saveWorkspace();});
$('liveRender').checked=!local;
function onAccess(enabled){
  canEdit=enabled;
  $('accessLabel').textContent=local?'本机':enabled?'可远程编辑':'共享预览';
  $('localSync').hidden=!enabled;
  $('accessLabel').title=enabled?'同步时另存工程':'使用工作站编辑链接可以同步和生成';
  if(!local)$('liveState').textContent=enabled?'等待工作站':'仅网页预览';
  if(!enabled)$('connection').textContent='共享预览';
  if(pages){
    resolveAccess();
    $('detailButton').hidden=!enabled||!campus;
    $('accessLabel').textContent=enabled?'远程编辑':'网页预览';
    $('liveState').textContent=enabled?'已连接':'未连接';
    if(enabled&&!document.querySelector('[data-pane="out"]').hidden)refreshRouteQueue();
  }
  updateOutput();
}
async function copyInvite(action,label){
  const field=$('inviteText');
  field.hidden=true;field.value='';
  const note=$('inviteNote');
  note.textContent=action==='issue'?'正在验证公网地址，失效时将重新连接…':'';
  for(const b of $('invitePanel').querySelectorAll('button'))b.disabled=true;
  try{
    const fixed=action==='pages';
    const {url,expires}=fixed?{url:$('copyPages').dataset.url}:await studioApi('/invite',{action});
    if(!url)throw Error('未配置固定网址。');
    const end=fixed?'':new Date(expires*1000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
    const validity=fixed?'可公开分享，未授予工作站权限。':
      (action==='issue'?'预计可用至 '+end+'，请保持工作站在线。':'有效至 '+end+'。')+'仅转发给可信人员。';
    try{
      await navigator.clipboard.writeText(url);
      note.textContent=label+'已复制。'+validity;
    }catch{
      field.value=url;field.hidden=false;field.select();
      note.textContent='请复制上方的'+label+'。'+validity;
    }
  }catch(e){note.textContent='未复制链接。'+e.message;message(note.textContent,true,5000);}
  finally{for(const b of $('invitePanel').querySelectorAll('button'))b.disabled=false;}
}
$('copyPages').onclick=()=>copyInvite('pages','固定网址');
$('copyInvite').onclick=()=>copyInvite('issue','公网编辑链接');
$('copyLanInvite').onclick=()=>copyInvite('issue-lan','局域网编辑链接');
$('revokeInvite').onclick=async()=>{
  try{
    await studioApi('/invite',{action:'revoke'});
    $('inviteText').hidden=true;$('inviteText').value='';
    $('inviteNote').textContent='公网与局域网编辑链接均已撤销。已提交的任务会继续执行。';
  }catch(e){message(e.message,true,5000);}
};
function taskSnapshot(syncOnly){
  syncRouteControls();
  if((syncOnly||$('useRoute').checked)&&routeDrafts.some(d=>d.waypoints.length&&!d.generated))
    throw Error('有航线尚未生成，请先生成平滑轨迹或清空未完成的航线。');
  if(new Set(generatedRoutes().map(r=>r.drone)).size!==generatedRoutes().length)throw Error('两架无人机需要不同编号。');
  const data=rig.snapshot();
  if(syncOnly)data.routes=generatedRoutes();
  const live=syncOnly||$('liveRender').checked;
  if(live&&!$('syncGround').checked&&!$('syncWeather').checked&&!data.routes.length)
    throw Error('请勾选要同步的设置、载入航线，或关闭生成前自动写入。');
  if(data.motion==='duet'&&data.routes.length!==2)throw Error('双机跟随需要两条已生成的航线，请启用航线或选择固定机位。');
  if(data.motion==='target'&&!data.routes.length&&!data.name.startsWith('TD20_'))throw Error('请先生成并启用无人机航线，再使用自动跟随。');
  return {...data,scene:meta.scene,live,
    keyframe:$('keyframe').checked,sync_ground:$('syncGround').checked,
    sync_weather:$('syncWeather').checked,
    proposal_id:loadedData===JSON.stringify(data.routes)?loadedId:''};
}

// Loading a preset or a saved proposal is a local edit. Only the explicit
// generate / submit buttons can send user data to the workstation.
function installRoutes(routes,frame,output='ground',id=''){
  setPickMode(false);
  timeline.reset();
  routeCount=Math.max(1,routes.length);
  for(let i=0;i<2;i++){
    clearRoutePreview(i);removeDronePreview(i);
    const r=routes[i];
    routeDrafts[i]={drone:'TD20_0'+(i+1),model:droneModels[0]?.id||'',scale:1,yaw:0,duration:15,
      ...r,waypoints:(r?.waypoints||[]).map(([x,y,z])=>({x,y,z})),
      camera:{enabled:true,lens:24,...r?.camera},generated:false,curve:null};
    if(r)buildCurve(i,routeDrafts[i].waypoints.map(toMapPosition));
  }
  $('routeTrack').options[1].hidden=routeCount<2;
  $('addRouteTrack').hidden=routeCount>1;
  $('useRoute').checked=!!routes.length;
  loadedId=id;loadedData=id?JSON.stringify(generatedRoutes()):'';
  $('frame').value=frame;
  showDraft(0);
  $('outputCamera').value=output||'ground';
  rig?.refresh();
  flightStatus('');
}
function presetRoutes(){
  const current=generatedRoutes();
  return current.length===2&&current.every((r,i)=>{
    const p=meta.duet.routes[i];
    return ['drone','model','duration','scale','yaw'].every(k=>r[k]===p[k])&&
      JSON.stringify(r.waypoints)===JSON.stringify(p.waypoints);
  });
}
function canReplaceRoutes(){
  return !routeDrafts.some(r=>r.waypoints.length)||
    (presetRoutes()&&generatedRoutes().every((r,i)=>r.camera.enabled===meta.duet.routes[i].camera.enabled&&r.camera.lens===meta.duet.routes[i].camera.lens))||
    confirm('将替换当前地图中编辑过的航线，是否继续？');
}
function restoreDuet(name,initial=false){
  if(!initial&&!canReplaceRoutes())return;
  installRoutes(meta.duet.routes,meta.duet.frame);
  rig.select(name||meta.duet.cameras[0].name,true);
  fitRoutes();
}
$('newRoutes').onclick=()=>{
  if(!rig||!canReplaceRoutes())return;
  installRoutes([],$('frame').value);
  if(['target','duet'].includes($('motionMode').value))$('motionMode').value='fixed';
  rig.refresh();
  $('pointX').focus();
};
async function loadSelectedProposal(){
  const id=$('routeProposal').value;
  const item=queue.find(p=>p.id===id);
  if(!item)return;
  try{
    let proposal=item;
    if(!proposal.payload){
      proposal=await studioApi('/routes/'+id);
    }
    if(!sameScene(proposal.payload.scene))throw Error('请先切换到航线所属的场景。');
    const routes=proposal.payload.routes;
    if(!Array.isArray(routes)||routes.length<1||routes.length>2)throw new Error('航线数据不完整');
    installRoutes(routes,proposal.payload.frame,proposal.payload.output_camera,id);
    tab('route');fitRoutes();
    message('已载入 '+routes.length+' 条工作站航线，可继续编辑。',false,5000);
  }catch(error){message(error.message,true,6000);}
}

populateDroneChoices();
$('placeDrone').onclick=()=>setPickMode(!pickMode);
$('routeTrack').onchange=e=>selectRouteDraft(Number(e.currentTarget.value));
$('addRouteTrack').onclick=()=>{
  if(routeCount>1)return;
  syncRouteControls();
  routeCount=2;
  $('routeTrack').options[1].hidden=false;
  $('routeTrack').options[1].textContent='航线 2 · TD20_02';
  $('addRouteTrack').hidden=true;
  selectRouteDraft(1);
  flightStatus('');
};
$('addWaypoint').onclick=()=>{
  const point={x:$('pointX').valueAsNumber,y:$('pointY').valueAsNumber,z:$('pointZ').valueAsNumber};
  if (!Object.values(point).every(Number.isFinite)) {flightStatus('请输入有效的 X、Y、Z 坐标。',true);return;}
  addRoutePoint(point);
  $('pointX').focus();$('pointX').select();
};
$('flightAltitude').oninput=()=>{$('pointZ').value=$('flightAltitude').value;};
$('generateRoute').onclick=generateRoute;
$('clearRoute').onclick=()=>{
  setPickMode(false);routePoints.length=0;routeGenerated=false;activeDraft().generated=false;
  renderWaypointList();clearRoutePreview(activeRouteIndex);removeDronePreview(activeRouteIndex);
  updateOutput();rig?.refresh();flightStatus('航线 '+(activeRouteIndex+1)+' 航点已清空。');
};
$('droneChoice').onchange=()=>{
  syncRouteControls();updateOutput();removeDronePreview(activeRouteIndex);
  if(routePoints.length)placePreviewDrone(routeCurve);
  rig?.refresh();
};
$('airframeChoice').onchange=refreshAirframePreview;
$('airframeScale').onchange=refreshAirframePreview;
$('airframeYaw').oninput=()=>{syncRouteControls();if(routePoints.length)placePreviewDrone(routeCurve);rig?.refresh();};
$('flightDuration').oninput=$('cameraLens').onchange=$('mountCamera').onchange=()=>{syncRouteControls();updateOutput();if(routeGenerated)placePreviewDrone(routeCurve);rig?.refresh();};
$('useRoute').onchange=()=>{updateOutput();rig?.refresh();};
$('outputCamera').onchange=()=>rig?.refresh();
$('syncGround').onchange=$('syncWeather').onchange=updateOutput;
$('refreshRoutes').onclick=()=>refreshRouteQueue();
$('routeProposal').onchange=()=>{
  const current=$('routeProposal').selectedOptions[0];
  $('loadProposal').disabled=!current||!current.value;
};
$('loadProposal').onclick=loadSelectedProposal;


const tabs=[...document.querySelectorAll('[data-tab]')];
function tab(name){
  if(pickMode && name!=='route')setPickMode(false);
  if(name!=='cam')rig?.stopPick();
  for(const b of tabs)b.setAttribute('aria-pressed',String(name===b.dataset.tab));
  for(const el of document.querySelectorAll('[data-pane]'))el.hidden=name!==el.dataset.pane;
  document.querySelector('.scroll').scrollTop=0;
  if(name==='out')refreshRouteQueue();
}
for(const b of tabs)b.onclick=()=>tab(b.dataset.tab);
window.addEventListener('hashchange',()=>{if(location.hash==='#output'&&rig)tab('out');});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(pickMode)setPickMode(false);rig?.stopPick();}});
document.addEventListener('keydown',e=>{
  if(!['w','a','s','d'].includes(e.key.toLowerCase())||e.altKey||e.ctrlKey||e.metaKey)return;
  const target=e.target;
  if(target instanceof HTMLElement && (target.isContentEditable||/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName)))return;
  if(target instanceof HTMLElement && target.closest('#controls'))return;
  e.preventDefault();
  const key=e.key.toLowerCase();
  if(!panKeys.size){setAuto(false);markView('');}
  panKeys.add(key);schedule();
});
document.addEventListener('keyup',e=>{
  const key=e.key.toLowerCase();
  if(panKeys.delete(key))schedule();
});
window.addEventListener('blur',()=>{panKeys.clear();schedule();});
$('fullButton').hidden = !document.fullscreenEnabled;
$('fullButton').onclick=async()=>{
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {message('当前浏览器不支持全屏模式',true);}
};
document.addEventListener('fullscreenchange',()=>{
  const text = document.fullscreenElement ? '退出全屏' : '全屏';
  $('fullButton').title = text;
  $('fullButton').lastChild.textContent=text;
  $('fullButton').setAttribute('aria-label',text);
});

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
// Let the workstation answer the permission check before optional aircraft downloads.
let resolveAccess,aircraftQueue=new Promise(resolve=>{resolveAccess=resolve;});
async function workstationModel(file,progress){
  const packed=file==='detail.glb';
  const load=async()=>{
    if(!canEdit)throw Error('请连接工作站');
    const blob=await readSharedFile(station+'/three-viewer/'+file+(packed?'.gz'+mapVersion:''),progress);
    return packed?new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():blob.arrayBuffer();
  };
  if(packed)return load();
  const result=aircraftQueue.then(load);
  aircraftQueue=result.then(()=>{},()=>{});
  return result;
}
function stats() {
  let count=0, triangles=0;
  campusRoot.traverseVisible(obj=>{
    if (!obj.isMesh) return;
    count++;
    triangles += (obj.geometry.index?.count ?? obj.geometry.attributes.position.count)/3 * (obj.isInstancedMesh ? obj.count : 1);
  });
  $('objectCount').textContent = count+' 个网格';
  $('triangleCount').textContent = (triangles/10000).toFixed(1)+' 万个三角形';
}
async function loadSharedModel(file,progress,cacheTag='') {
  const packed=[site+'.glb','detail.glb'].includes(file);
  const source=file===site+'.glb'?site+'-public.glb':file;
  const url=source+(packed?'.gz'+mapVersion:'');
  const blob=await readSharedFile(url,progress,cacheTag);
  const data=packed?await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():await blob.arrayBuffer();
  return loader.parseAsync(data,new URL('.',location.href).href);
}
async function loadModel(file,progress=()=>{},cacheTag='') {
  if(pages){
    if(file===site+'.glb'){
      const response=await fetch(site+'-public.bin'+mapVersion,{cache:'force-cache'});
      if(!response.ok)throw Error('场景文件读取失败');
      const size=Number(response.headers.get('Content-Length'));
      let count=0;
      const measured=response.body.pipeThrough(new TransformStream({transform(data,controller){
        count+=data.byteLength;
        if(size)progress(Math.min(99,Math.floor(count*100/size)));
        controller.enqueue(data);
      }}));
      const data=await new Response(measured.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      progress(100);
      return loader.parseAsync(data,document.baseURI);
    }
    if(station)try{
      return await loader.parseAsync(await workstationModel(file,progress),document.baseURI);
    }catch(error){if(file==='detail.glb')throw error;}
    const {previewAircraft}=await import('./preview-aircraft.js?v=pages1');
    return {scene:previewAircraft(file)};
  }
  if(chunked&&'DecompressionStream' in window)return loadSharedModel(file,progress,cacheTag);
  const tag=file===site+'.glb'||file==='detail.glb'?mapVersion:'';
  return loader.loadAsync(file+tag,event=>{
    if (event.total) progress(Math.min(100,Math.round(100*event.loaded/event.total)));
  });
}
async function loadGeometry(file,progress,cacheTag='') {
  const gltf=await loadModel(file,progress,cacheTag);
  gltf.scene.traverse(obj=>{
    if (obj.isMesh) weather.prepare(obj);
  });
  campusRoot.add(gltf.scene);
  campusBounds.expandByObject(gltf.scene);
  renderer.shadowMap.needsUpdate=true;
  stats();
  schedule();
  return gltf.scene;
}
$('detailButton').disabled=true;
$('detailButton').onclick=async()=>{
  const btn=$('detailButton');
  btn.disabled=true;
  try {
    if (!detailRoot) detailRoot=await loadGeometry('detail.glb',percent=>btn.textContent='加载中 '+percent+'%');
    else detailRoot.visible = !detailRoot.visible;
    btn.textContent = detailRoot.visible?'隐藏近景细节':'显示近景细节';
    stats();
    schedule();
  } catch (error) {
    btn.textContent='重试加载近景细节';
    message('近景细节加载失败，地图主体仍可用。',true);
  } finally { btn.disabled=false; }
};

function saveWorkspace(){
  syncRouteControls();
  const inputs={};
  for(const el of document.querySelectorAll('#cameraInspector input, #keyframe, #motionMode, #flightAltitude, #pointZ, #useRoute, #outputCamera')){
    if(el.id&&el.id!=='search')inputs[el.id]=el.type==='checkbox'?el.checked:el.value;
  }
  const drafts=routeDrafts.map(({curve,...data})=>data);
  sessionStorage.setItem('awgenWorkspace:'+site,JSON.stringify({source:meta.source,inputs,drafts,
    camera:$('cameraList').value,edits:rig.storedEdits(),activeRouteIndex,routeCount,key,amounts,loadedId,loadedData,offset:timeline.frame()}));
}
function restoreWorkspace(){
  const item=JSON.parse(sessionStorage.getItem('awgenWorkspace:'+site)||'null');
  if(item?.source!==meta.source&&!(campus&&item?.source==='北航学院路地图-2026-12-24_21-45-17.blend'))return;
  if(!rig.select(item.camera))return false;
  // Older tabs saved the untouched native camera even when no route existed.
  // Migrate only that empty state, keeping manually edited drafts intact.
  if(!item.edits&&!item.drafts.some(r=>r.waypoints.length)&&!rig.isPreset()&&
      (item.camera==='TD20_18_CAM_500m_100mm'||(!campus&&$('cameraList').selectedIndex===0))&&
      ['x','y','z','rx','ry','rz','lens','sensor','frame','motionMode','focus','clipStart','clipEnd'].every(id=>item.inputs[id]===$(id).value)&&
      item.inputs.dof===$('dof').checked){
    key=item.key;Object.assign(amounts,item.amounts);adjustWeather();
    return false;
  }
  rig.loadEdits(item.edits);
  for(const [id,value] of Object.entries(item.inputs)){
    const el=document.getElementById(id);
    if(!el||!el.matches('input,select')||id==='outputCamera')continue;
    if(typeof value==='boolean')el.checked=value;else el.value=value;
  }
  for(const d of item.drafts){if(d.generated&&(!Array.isArray(d.waypoints)||d.waypoints.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||!Number.isFinite(p.z))))return;}
  routeCount=item.routeCount;
  $('routeTrack').options[1].hidden=routeCount<2;
  $('addRouteTrack').hidden=routeCount>1;
  for(const [i,d] of item.drafts.entries()){
    routeDrafts[i]={...d,curve:null};
    if(d.generated)buildCurve(i,d.waypoints.map(toMapPosition));
    if(d.waypoints.length)placePreviewDrone(routeDrafts[i].curve,i);
  }
  loadedId=item.loadedId;loadedData=item.loadedData;
  showDraft(item.activeRouteIndex);
  $('outputCamera').value=item.inputs.outputCamera||'ground';
  if(!$('outputCamera').value)$('outputCamera').value='ground';
  key=item.key;Object.assign(amounts,item.amounts);adjustWeather();
  timeline.restore(Number.isInteger(item.offset)?item.offset:0);
  if(rig.isPreset()&&presetRoutes())fitRoutes();
  return true;
}
async function start() {
  adjustWeather();
  resize();
  try {
    const [data,sets]=await Promise.all([prefix+'model.json'+mapVersion,'duet.json?v=campus203017'].map(async file=>{
      const res=await fetch(file,{cache:'force-cache'});
      if(!res.ok)throw Error('场景信息读取失败');
      return res.json();
    }));
    const duet=sets[site];
    if(duet?.scene!==data.scene||duet.source!==data.source)throw Error('双机预设与地图版本不一致');
    meta={...data,site,prefix,duet};
    const modelCacheTag=[data.source,data.version||1,data.files?.[site]?.bytes||''].join('|');
    await loadGeometry(site+'.glb',percent=>{
      $('progressBar').style.width=percent+'%';
      $('progressText').textContent=percent===100?'正在准备三维画面…':'正在加载场景模型　'+percent+'%';
    },modelCacheTag);
    Object.assign(meta,placementSurfaces(campusRoot,site));
    $('sourceName').textContent = meta.source+(meta.trees?' · '+meta.trees+' 棵树':'');
    if(!campus)$('sourceName').textContent=meta.scene;
    $('detailButton').disabled=!campus;
    if(site==='forest'){
      camera.far=1800;
      controls.maxDistance=1100;
      $('hint').textContent='左键旋转　W A S D 平移　滚轮缩放　双击聚焦';
    }
    if(site==='city')controls.maxDistance=2800;
    $('loading').hidden=true;
    schedule();
    const modelsReady=loadDroneModels().catch(error=>message('无人机库暂时无法载入。'+error.message,true,5000));
    desk=videoDesk({sceneName:meta.scene,message,snapshot:taskSnapshot,onDraft:()=>rig?.refresh(false),onAccess,onPlayback:()=>timeline.pause(),
      onBusy:busy=>{syncing=busy;updateOutput();},onSynced:()=>refreshRouteQueue()});
    rig=await cameraRig({canvas,scene,camera,controls,renderer,weather,desk,meta,loadModel,
        setView,markView,setAuto,routeRoot,getRoute,getRoutes,routePoseFor,timeline,
        restoreDuet,presetRoutes,refit:()=>{if(selectedView==='routes')fitRoutes();},
        outputCamera:()=>$('outputCamera').value,pick,schedule,message,
        getWeather:()=>({weather:key,strength:amounts[key]}),
        studioApi,getDrones:()=>dronePreviews.filter((p,i)=>p&&routeDrafts[i].generated)});
    await modelsReady;
    let restored=false;
    try{restored=restoreWorkspace();}catch(error){message('上次的草稿无法读取，已载入双机预设。',true);}
    if(!restored){
      const requested=Number(new URLSearchParams(location.search).get('shot'));
      restoreDuet(duet.cameras[requested-1]?.name,true);
    }
    rig.commitPosition();rig.refresh(false);
    if(location.hash==='#output')tab('out');
    desk.start();
    $('cameraInspector').dataset.ready='true';
    schedule();
  } catch (error) {
    if($('loading').hidden)message('地图已打开，但相机设置载入失败。'+error.message,true,0);
    else $('progressText').textContent = '场景模型载入失败，请刷新重试。'+error.message;
  }
}
start();
