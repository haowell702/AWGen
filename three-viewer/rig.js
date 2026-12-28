import * as T from '../vendor/three.bundle.js';
const $=id=>{
  const el=document.getElementById(id);
  if(!el){
    const hint=document.getElementById('progressText');
    if(hint)hint.textContent='AWGen 页面文件版本不一致，正在阻止不完整初始化。请强制刷新网页后重试。';
    throw new Error('AWGen 页面与脚本版本不一致，缺少界面元素 '+id+'。请强制刷新网页。');
  }
  return el;
};
import {local} from './station.js?v=pages2';
const axes=['x','y','z'], eulerIds=['rx','ry','rz'];
const fields={lens:'lens',sensor:'sensor_width',clipStart:'clip_start',clipEnd:'clip_end',focus:'focus_distance'};
const rad=Math.PI/180;
const basis=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),-Math.PI/2);
const toWeb=([x,y,z])=>new T.Vector3(x,z,-y);
const toScene=p=>[p.x,-p.z,p.y];
const n=id=>$(id).valueAsNumber;
const round=(v,d=3)=>Number(v.toFixed(d));
const put=(ids,vals)=>ids.forEach((id,i)=>$(id).value=round(vals[i],5));
const numberFields=[...axes,...eulerIds,...Object.keys(fields)];
async function readJSON(url,version=''){
  const packedURL=url.replace(/\.json$/,'-packed.json');
  const tag=version?'?v='+encodeURIComponent(version):'';
  try{
    const response=await fetch(packedURL+tag,{cache:'force-cache'});
    if(response.ok){
      const payload=await response.json();
      if(payload.$awgen==='gzip-base64'&&'DecompressionStream' in window){
        const binary=atob(payload.data);
        const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
        const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        return new Response(stream).json();
      }
      if(payload.$awgen!=='gzip-base64')return payload;
    }
  }catch{}
  const response=await fetch(url+tag,{cache:'force-cache'});
  if(!response.ok)throw Error(url+' 加载失败');
  return response.json();
}
function sample(keys,frame,qOffset) {
  let i=keys.findIndex(k=>k[0]>=frame);
  if(i<0)i=keys.length-1;
  const a=keys[Math.max(0,i-1)],b=keys[i];
  const t=T.MathUtils.clamp((frame-a[0])/(b[0]-a[0]||1),0,1);
  const q=new T.Quaternion().fromArray(a,qOffset).slerp(new T.Quaternion().fromArray(b,qOffset),t);
  const pos=qOffset===4?new T.Vector3().fromArray(a,1).lerp(new T.Vector3().fromArray(b,1),t):null;
  return {q,pos};
}
function showRotation(q) {
  const e=new T.Euler().setFromQuaternion(q,'ZYX');
  put(eulerIds,[e.x/rad,e.y/rad,e.z/rad]);
}
function cameraValues() {
  const v={location:axes.map(n),rotation:eulerIds.map(id=>n(id)*rad),dof:$('dof').checked};
  for(const [id,key] of Object.entries(fields))v[key]=n(id);
  return v;
}
function validValues() {
  return numberFields.every(id=>Number.isFinite(n(id))) && n('lens')>=1 && n('sensor')>=1 && n('sensor')<=100 &&
    n('clipStart')>=.0001 && n('clipEnd')>n('clipStart') && n('focus')>=0;
}
function setValues(data) {
  put(axes,data.location);
  if(data.rotation)put(eulerIds,data.rotation.map(a=>a/rad));
  for(const [id,key] of Object.entries(fields))$(id).value=round(data[key],5);
  $('dof').checked=data.dof;
}
function marker(id,point,camera,canvas,offset=0) {
  const p=point.clone().project(camera),el=$(id);
  el.hidden=p.z>1||p.z< -1||Math.abs(p.x)>1||Math.abs(p.y)>1;
  if(el.hidden)return;
  const x=(p.x+1)*canvas.clientWidth/2;
  el.style.left=x+'px';
  el.style.top=((1-p.y)*canvas.clientHeight/2+offset)+'px';
  el.classList.toggle('flip',x>canvas.clientWidth-115);
}

export async function cameraRig(env) {
  const {canvas,scene,camera,controls,renderer,weather,desk,meta,loadModel,
    setView,markView,setAuto,routeRoot,getRoute,getRoutes,pick,schedule,message,getWeather,getDrones,
    outputCamera,routePoseFor,timeline,studioApi}=env;
  const catalog=await readJSON(meta.prefix+'cameras.json',meta.version);
  const legacy=catalog.cameras.some(c=>c.name.startsWith('TD20_'));
  const drones=legacy?await readJSON('drones.json'):{};
  if(catalog.source!==meta.source)throw Error('相机与地图版本不一致');
  const originals=catalog.cameras, presets=meta.duet.cameras;
  const allCameras=[...presets,...originals];
  let cams=presets;
  const isPreset=()=>cams===presets;
  const number=c=>presets.includes(c)?c.name.slice(-2):!legacy?String(originals.indexOf(c)+1).padStart(2,'0'):c.name.slice(5,7);
  function title(c){
    if(presets.includes(c))return number(c)+' · '+c.label+' · '+(c.motion==='duet'?'跟随':'固定');
    return !legacy?c.label:c.label+' · '+number(c);
  }
  const shot=new T.PerspectiveCamera(40,832/480,.1,3500);
  const ctx=$('draft').getContext('2d');
  const helper=new T.Group(),air=new T.Group();
  scene.add(helper,air);
  // A finite extent makes the camera direction visible even with a kilometre-scale far plane.
  const lines=new T.LineSegments(new T.BufferGeometry(),new T.LineBasicMaterial({
    color:0x087dff,depthTest:false,depthWrite:false,transparent:true,opacity:.96}));
  const face=new T.Mesh(new T.BufferGeometry(),new T.MeshBasicMaterial({
    color:0x167bff,side:T.DoubleSide,depthTest:false,depthWrite:false,transparent:true,opacity:.18}));
  helper.add(lines,face);
  lines.renderOrder=50;face.renderOrder=49;
  const pin=$('cameraPin');
  let cam,mode='',drag,dragStart=null,dragMoved=false,dirty=true,dronePos=null,asset='';
  const fleet=new Map();
  function updateAsset(id) {
    if(asset===id)return;
    asset=id;air.clear();
    if(!fleet.has(id))fleet.set(id,loadModel('air-'+id.slice(-2)+'.glb').then(g=>{
      g.scene.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
      return g.scene;
    }));
    fleet.get(id).then(model=>{
      if(asset!==id)return;
      air.add(model);dirty=true;schedule();
    }).catch(()=>{fleet.delete(id);message('机型加载失败，仍可通过地图标记定位。',true);});
  }
  function updatePlane() {
    const route=getRoute();
    const id=route?.drone||cam.name.slice(0,7);
    const keys=drones[id], frame=n('frame')+timeline.frame();
    if(route){
      dronePos=routePoseFor(id).position;
      air.visible=false;$('dronePin').hidden=true;return;
    }
    if(!keys){
      air.visible=false;
      dronePos=new T.Vector3();
      $('droneTag').textContent='UAV '+id.slice(-2);
      $('dronePin').hidden=!route;
      return;
    }
    const {pos,q}=sample(keys,frame,4);
    dronePos=toWeb(pos.toArray());
    air.visible=!route && frame>=keys[0][0] && frame<=keys.at(-1)[0];
    if(air.visible) {
      updateAsset(id);
      air.position.copy(dronePos);
      air.quaternion.copy(basis).multiply(q).multiply(basis.clone().invert());
    }
    $('droneTag').textContent='UAV '+id.slice(-2);
    $('dronePin').hidden=!route&&!air.visible;
  }
  function followDelta(offset=timeline.frame()){
    const routes=getRoutes();
    const delta=new T.Vector3();
    if($('motionMode').value!=='duet'||routes.length!==2)return delta;
    for(const r of routes){
      delta.add(routePoseFor(r.drone,offset).position).sub(toWeb(r.waypoints[0]));
    }
    return delta.multiplyScalar(.5);
  }
  function mapExtent(){
    if(!isPreset()||!validValues()||!env.presetRoutes())return [];
    const base=toWeb(cameraValues().location);
    return [base,base.clone().add(followDelta(374))];
  }
  function updateFrustum() {
    const p=shot.position;
    const length=T.MathUtils.clamp(dronePos.distanceTo(p),isPreset()?3:65,190);
    const halfHeight=Math.tan(shot.fov*rad/2)*length,halfWidth=halfHeight*shot.aspect;
    const c=[[-1,1],[1,1],[1,-1],[-1,-1]].map(([x,y])=>
      new T.Vector3(x*halfWidth,y*halfHeight,-length).applyQuaternion(shot.quaternion).add(p));
    const pts=[],tri=[];
    for(let i=0;i<4;i++){
      pts.push(p,c[i],c[i],c[(i+1)%4]);tri.push(p,c[i],c[(i+1)%4]);
    }
    pts.push(p,new T.Vector3(p.x,0,p.z));
    lines.geometry.setFromPoints(pts);
    face.geometry.setFromPoints(tri);
    for(const o of [lines,face])o.geometry.computeBoundingSphere();
  }
  let cached={};
  function safeHeight(x,y,z,snap=false){
    // These exact poses were checked on the source meshes. A coarser
    // overview mesh can otherwise snap an open-air lens to a rooftop.
    if(!snap&&cam?.values&&cam.values.location.every((a,i)=>a===[x,y,z][i]))return z;
    if(cached.x!==x||cached.y!==y)cached={x,y,surface:meta.surface(x,-y)};
    const surface=cached.surface;
    if(!surface)return Math.max(z,.2);
    return snap?surface.eye:Math.max(surface.min,z);
  }
  function commitPosition(){
    const [x,y,z]=axes.map(n);
    if(![x,y,z].every(Number.isFinite))return;
    const safe=safeHeight(x,y,z);
    if(safe>z+.00001){
      $('z').value=Math.ceil(safe*1000)/1000;
      message('已将镜头移至表面上方');
    }
  }
  function refresh(returnToMap=true){
    if(!cam||!validValues()||!Number.isInteger(n('frame')))return;
    updatePlane();
    const v=cameraValues();
    const [x,y,z]=v.location;
    const motion=$('motionMode').value;
    shot.position.copy(toWeb([x,y,safeHeight(x,y,z)]));
    if(motion==='duet')shot.position.add(followDelta());
    shot.up.set(0,1,0);
    shot.quaternion.copy(basis).multiply(new T.Quaternion().setFromEuler(new T.Euler(...v.rotation,'ZYX')));
    if($('motionMode').value==='animated'&&timeline.frame()){
      const base=sample(cam.keys,n('frame'),1).q;
      const animated=sample(cam.keys,n('frame')+timeline.frame(),1).q;
      shot.quaternion.multiply(base.invert()).multiply(animated);
    }
    if(((!isPreset()&&legacy)||getRoute()) && motion==='target' && shot.position.distanceTo(dronePos)>.01)shot.lookAt(dronePos);
    shot.near=v.clip_start;shot.far=v.clip_end;
    const routes=getRoutes();
    const mounted=routes.find(route=>route.drone===outputCamera?.());
    if(isPreset()&&routes.length===2&&motion!=='target'){
      dronePos=dronePos.clone().lerp(routePoseFor(routes[1].drone).position,.5);
    }
    $('positionTitle').textContent=motion==='duet'?'相机起始位置':'相机位置';
    if(isPreset()){
      const calibrated=routes.length===2&&env.presetRoutes()&&cam.motion===motion&&
        v.location.every((a,i)=>Math.abs(a-cam.values.location[i])<.00001)&&
        v.rotation.every((a,i)=>Math.abs(a-cam.values.rotation[i])<.00001)&&
        v.lens===cam.values.lens&&v.sensor_width===cam.values.sensor_width;
      $('showCrossing').disabled=!calibrated;
      $('showCrossing').title=calibrated?'跳转到两机局部重叠的时刻':'请先恢复预设机位和双机航线';
    }
    if(mounted?.camera?.enabled){
      const pose=routePoseFor(mounted.drone);
      shot.position.copy(pose.position).addScaledVector(pose.direction,pose.nose);
      shot.up.copy(pose.normal);
      shot.lookAt(shot.position.clone().add(pose.direction));
      shot.near=.05;shot.far=20000;
      shot.fov=2*Math.atan(36/(2*mounted.camera.lens*shot.aspect))/rad;
    }else shot.fov=2*Math.atan(v.sensor_width/(2*v.lens*shot.aspect))/rad;
    shot.updateProjectionMatrix();
    updateFrustum();
    const lens=mounted?.camera.lens||v.lens;
    $('camTag').textContent=(mounted?mounted.drone:'CAM '+number(cam))+' · '+lens+' mm';
    if(returnToMap)desk.draft();
    if(desk.isDraft()) {
      $('shotName').textContent=mounted?mounted.drone+' · 机载相机':title(cam);
      $('shotLens').textContent=lens+' mm';
      $('shotInfo').textContent='机位 '+toScene(shot.position).map(a=>round(a,1)).join(' / ')+' m';
      $('timecode').textContent='F '+String(n('frame')+timeline.frame()).padStart(4,'0');
    }
    dirty=true;schedule();
  }
  function draw(){
    if(outputCamera()==='ground')marker('cameraPin',shot.position,camera,canvas);
    else pin.hidden=true;
    if(dronePos && air.visible)marker('dronePin',dronePos,camera,canvas);
    if(!dirty||!desk.isDraft())return;
    dirty=false;
    // Draw the selected camera to part of the shared buffer, copy it, then draw the map.
    const factor=Math.min(1,canvas.clientWidth/832,canvas.clientHeight/480);
    const w=832*factor,h=480*factor,dpr=renderer.getPixelRatio();
    const drones=getDrones();
    helper.visible=false;
    const previous=routeRoot.children.map(o=>o.visible);
    routeRoot.children.forEach(o=>o.visible=drones.includes(o)&&o.visible&&o.userData.drone!==outputCamera()&&!!getRoute());
    try{
      renderer.setViewport(0,0,w,h);
      renderer.setScissor(0,0,w,h);renderer.setScissorTest(true);
      weather.render(shot,{getDistance:()=>120,getPolarAngle:()=>Math.PI/2},true);
      const size=Math.round(h*dpr);
      ctx.drawImage(canvas,0,canvas.height-size,Math.round(w*dpr),size,0,0,832,480);
    }finally{
      helper.visible=true;
      routeRoot.children.forEach((o,i)=>o.visible=previous[i]);
      renderer.setScissorTest(false);renderer.setViewport(0,0,canvas.clientWidth,canvas.clientHeight);
    }
  }
  function snapshot() {
    commitPosition();
    if(!validValues())throw Error('请检查相机参数、裁剪距离和焦距。');
    const frame=n('frame');
    if(!Number.isInteger(frame)||frame<1||frame>9000)throw Error('起始帧应在 1 至 9000 之间。');
    const route=getRoute();
    if(route && (!Number.isFinite(route.duration)||route.duration<1||route.duration>600))
      throw Error('航线时长应为 1 至 600 秒。');
    return {scene:meta.scene,name:cam.name,frame,motion:$('motionMode').value,values:cameraValues(),...getWeather(),route,routes:getRoutes(),
      output_camera:outputCamera?.()||'ground'};
  }
  const edits=new Map();
  function remember(){
    if(cam&&isPreset()&&validValues())edits.set(cam.name,{values:cameraValues(),motion:$('motionMode').value});
  }
  function storedEdits(){
    remember();
    return Object.fromEntries(edits);
  }
  function loadEdits(saved){
    for(const c of presets){
      const edit=saved?.[c.name];
      if(edit?.values&&['fixed','duet','target'].includes(edit.motion))edits.set(c.name,edit);
    }
  }
  function select(name,reset=false){
    const c=allCameras.find(x=>x.name===name);
    if(!c)return false;
    if(reset)edits.delete(name);
    else remember();
    const next=presets.includes(c)?presets:originals;
    const pairing=next===presets&&cam&&isPreset();
    if(!pairing)timeline.reset();
    const rebuild=next!==cams||!$('cameraList').options.length;
    cams=next;
    cam=c;
    if(rebuild){
      $('search').value='';
      $('search').closest('label').hidden=isPreset();
      $('duetControls').hidden=!isPreset();
      $('cameraTitle').textContent=isPreset()?'双机机位':'场景相机';
      $('cameraLibrary').textContent=isPreset()?'原场景相机':'双机预设';
      $('motionMode').querySelector('[value=animated]').disabled=isPreset()||!legacy;
      $('motionMode').querySelector('[value=duet]').disabled=!isPreset();
      search();
    }
    $('cameraList').value=cam.name;
    $('outputCamera').value='ground';
    if(isPreset()){
      if(!pairing)$('frame').value=meta.duet.frame;
      const settings=edits.get(name)||c;
      $('motionMode').value=settings.motion;
      setValues(settings.values);
      const first=presets.indexOf(c)&~1;
      ['fixedShot','followShot'].forEach((id,i)=>{
        const item=presets[first+i];
        $(id).textContent=number(item)+'  '+(i?'跟随':'固定');
        $(id).setAttribute('aria-pressed',String(item===c));
        $(id).onclick=()=>select(item.name);
      });
      $('showCrossing').textContent='查看交错 · '+(cam.crossing/25).toFixed(2)+' s';
    }else{
      $('frame').value=cam.start;
      $('motionMode').value=legacy?'animated':'fixed';
      setValues(c);showRotation(sample(cam.keys,cam.start,1).q);
    }
    commitPosition();
    refresh();
    if(isPreset())env.refit();
    return true;
  }
  function search(){
    const q=$('search').value.trim().toLowerCase();
    const list=$('cameraList');list.replaceChildren();
    const filtered=cams.filter(c=>(c.label+' '+c.name).toLowerCase().includes(q));
    for(const item of filtered){
      const label=isPreset()?title(item)+' · '+item.values.lens+' mm':!legacy?number(item)+' · '+item.label+' · '+round(item.lens,2)+' mm':
        number(item)+' · '+item.label+'　'+item.name.split('_')[3]+' / '+item.lens+' mm';
      list.add(new Option(label,item.name));
    }
    $('camCount').textContent=isPreset()?cams.length+' 个':filtered.length+' / '+cams.length+' 台';
    if(cam&&filtered.includes(cam))list.value=cam.name;
    else if(cam&&filtered.length)select(filtered[0].name);
  }
  let lastPreset=presets[0], lastOriginal=originals.find(c=>c.name==='TD20_18_CAM_500m_100mm')||originals[0];
  $('cameraLibrary').onclick=()=>{
    if(isPreset()){lastPreset=cam;select(lastOriginal.name);}
    else{lastOriginal=cam;select(lastPreset.name);}
  };
  $('restoreDuet').onclick=()=>env.restoreDuet(cam.name);
  $('showCrossing').onclick=()=>{
    $('outputCamera').value='ground';
    timeline.restore(cam.crossing);
    refresh();
  };
  $('search').oninput=search;
  $('cameraList').onchange=e=>select(e.target.value);
  $('restoreCam').onclick=()=>select(cam.name,true);
  $('motionMode').onchange=()=>refresh();
  $('dof').onchange=()=>refresh();
  for(const id of numberFields)$(id).oninput=()=>{
    if(eulerIds.includes(id)&&$('motionMode').value==='target')$('motionMode').value='fixed';
    refresh();
  };
  for(const id of axes)$(id).onchange=()=>{commitPosition();refresh();};
  $('ground').onchange=()=>{
    if($('ground').checked&&validValues())move(toWeb(cameraValues().location).add(followDelta()),true);
  };
  function jump(){
    const f=n('frame');
    if(!Number.isInteger(f)||f<1||f>9000){message('请输入 1 至 9000 的整数帧号。',true);return;}
    timeline.reset();
    if($('motionMode').value==='animated')showRotation(sample(cam.keys,f,1).q);
    refresh();
  }
  $('frame').onchange=jump;
  $('setFrame').onclick=async()=>{
    jump();
    if(!local||!$('frame').checkValidity())return;
    try{
      const before=await bridge('state');
      if(!await connected(before))return message('已更新地图机位。请先在建模软件中打开对应的场景工程。',true);
      const state=await bridge('frame',{frame:n('frame')});
      await connected(state);
    }catch(error){bridgeError(error);message('已更新地图机位。'+$('liveState').textContent);}
  };
  $('locate').onclick=()=>{
    setAuto(false);markView('');
    controls.target.copy(shot.position);
    camera.position.copy(shot.position).add(new T.Vector3(105,240,170).multiplyScalar(meta.site==='forest'?.17:1));
    controls.update();schedule();
  };
  function setPick(next) {
    mode=next;
    canvas.classList.toggle('picking',!!mode);
    $('moveCam').setAttribute('aria-pressed',String(mode==='move'));
    $('aimCam').setAttribute('aria-pressed',String(mode==='aim'));
    if(next==='move')setView('top');
    $('hint').textContent=next==='move'?'点击地图设置相机位置 · Esc 退出':next==='aim'?'点击场景中的瞄准点 · Esc 退出':'左键旋转　W A S D 平移　滚轮缩放　双击聚焦';
  }
  $('moveCam').onclick=()=>setPick(mode==='move'?'':'move');
  $('aimCam').onclick=()=>setPick(mode==='aim'?'':'aim');
  function move(p,snap){
    if(!p||Math.abs(p.x)>2000||Math.abs(p.z)>2000)return false;
    const x=round(p.x,5),y=round(-p.z,5);
    const delta=followDelta();
    const z=safeHeight(x,y,Number.isFinite(n('z'))?n('z')+delta.y:0,snap);
    if(outputCamera()!=='ground')$('outputCamera').value='ground';
    put(axes,toScene(toWeb([x,y,z]).sub(delta)));commitPosition();refresh();return true;
  }
  function handleMapClick(e){
    if(!mode)return false;
    if(mode==='move'){
      if(!move(meta.pick(e,canvas,camera),$('ground').checked)){
        message('请选择地面或屋顶',true);return true;
      }
    }
    else {
      const point=pick(e)?.point;
      if(!point||point.distanceTo(shot.position)<.1){message('请点击与机位不同的建筑或地面。',true);return true;}
      if($('motionMode').value!=='duet')$('motionMode').value='fixed';
      shot.lookAt(point);
      showRotation(basis.clone().invert().multiply(shot.quaternion));refresh();
    }
    setPick('');return true;
  }
  pin.onpointerdown=e=>{
    if(e.button!==0)return;
    setAuto(false);timeline.pause();
    dragStart={x:e.clientX,y:e.clientY};dragMoved=false;
    const rect=pin.getBoundingClientRect();
    drag={x:rect.left+rect.width/2-e.clientX,y:rect.top+rect.height/2-e.clientY};
    pin.setPointerCapture(e.pointerId);
  };
  pin.onpointermove=e=>{
    if(!drag)return;
    if(dragStart&&Math.hypot(e.clientX-dragStart.x,e.clientY-dragStart.y)>4)dragMoved=true;
    if(!dragMoved)return;
    const p=meta.pick({clientX:e.clientX+drag.x,clientY:e.clientY+drag.y},canvas,camera);
    if(p)move(p,$('ground').checked);
  };
  pin.onpointercancel=pin.onlostpointercapture=()=>{drag=null;dragStart=null;dragMoved=false;};
  pin.onpointerup=()=>{
    if(dragStart&&!dragMoved)$('cameraTab').click();
    drag=null;dragStart=null;dragMoved=false;
  };
  pin.onkeydown=e=>{
    if(e.key==='Enter'||e.key===' '){e.preventDefault();$('cameraTab').click();}
  };
  async function bridge(path,body,timeout=12000){
    if(path==='state'&&!body)return studioApi('/state');
    const res=await fetch('http://127.0.0.1:8765/api/'+path,{cache:'no-store',signal:AbortSignal.timeout(timeout),
      ...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    if(!res.ok)throw Error((await res.json()).error||'建模软件接口错误');
    return res.json();
  }
  async function connected(state) {
    const label=$('liveState');
    label.title=state.source||'未保存工程';
    if(state.scene!==meta.scene){
      label.textContent='已连接 · 其他场景';
      return false;
    }
    const copy=state.source!==meta.source;
    if(copy&&state.base_source!==meta.source){
      const {jobs}=await studioApi('/jobs');
      if(!state.source||!jobs.some(j=>j.scene===meta.scene&&j.project===state.source)){
        label.textContent='已连接 · 工程待确认';
        return false;
      }
    }
    label.textContent=state.dirty?'已连接 · 后台另存':copy?'已连接 · 副本':'已连接 · '+state.frame+' 帧';
    label.title+=' · 第 '+state.frame+' 帧'+(state.dirty?'，当前修改未保存，同步时会在后台从底图另存':'');
    return true;
  }
  function bridgeError(error){
    const label=$('liveState');
    label.title=error.message;
    label.textContent=error.name==='TimeoutError'?'响应超时':error.status===503||error instanceof TypeError?'建模软件未连接':'状态读取失败';
  }
  let checking=false;
  async function checkBridge(){
    if(!local||checking||document.hidden)return;
    checking=true;
    try{await connected(await bridge('state',null,5000));}
    catch(error){bridgeError(error);}
    finally{checking=false;}
  }
  select(presets[0].name);
  if(local){
    checkBridge();
    $('outputTab').addEventListener('click',checkBridge);
    setInterval(()=>{if(!$('liveState').closest('section').hidden)checkBridge();},15000);
  }
  else{
    $('liveState').textContent='网页预览';
  }
  $('loadParams').onclick=async()=>{
    try{
      const data=await studioApi('/jobs/'+$('history').value+'/parameters');
      if(!select(data.name))throw Error('请选择本场景的成片。');
      setValues(data.values);$('frame').value=data.frame;
      commitPosition();
      $('motionMode').value=data.motion;refresh();message('已载入视频的相机参数。');
    }catch(error){message(error.message,true);}
  };
  return {draw,refresh,snapshot,commitPosition,select,isPreset,mapExtent,storedEdits,loadEdits,handleMapClick,picking:()=>!!mode,stopPick:()=>setPick('')};
}
