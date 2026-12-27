import * as T from '../vendor/three.bundle.js';

const $=id=>document.getElementById(id);
const fps=25, colors=['#0094ff','#ff7a18'];
const world=p=>new T.Vector3(p.x,p.z,-p.y);
const up=new T.Vector3(0,1,0);

// Match the workstation's 16 subdivisions per Bézier span and linear Follow Path offset.
export function flightCurve(points){
  const curve=new T.CatmullRomCurve3(points,false,'centripetal');
  const samples=curve.getPoints(16*(points.length-1)),lengths=[0];
  for(let i=1;i<samples.length;i++)lengths.push(lengths[i-1]+samples[i].distanceTo(samples[i-1]));
  // Transport the aircraft up vector around the curve, preserving bank through turns.
  const rotations=[];
  let previous=null,normal=up.clone();
  for(let i=0;i<samples.length;i++){
    const direction=curve.getTangent(i/(samples.length-1));
    if(direction.lengthSq()<1e-8)direction.copy(previous||new T.Vector3(1,0,0));
    if(previous)normal.applyQuaternion(new T.Quaternion().setFromUnitVectors(previous,direction));
    const right=direction.clone().cross(normal);
    if(right.lengthSq()<1e-8)right.set(0,0,1);
    right.normalize();
    normal=right.clone().cross(direction).normalize();
    rotations.push(new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(direction,normal,right)));
    previous=direction;
  }
  function at(offset){
    const distance=T.MathUtils.clamp(offset,0,1)*lengths.at(-1);
    let lo=0,hi=samples.length-1;
    while(hi-lo>1){
      const mid=(lo+hi)>>1;
      if(lengths[mid]<distance)lo=mid;else hi=mid;
    }
    const t=(distance-lengths[lo])/(lengths[hi]-lengths[lo]||1);
    return {position:samples[lo].clone().lerp(samples[hi],t),rotation:rotations[lo].clone().slerp(rotations[hi],t)};
  }
  return {samples,at};
}

export function flightPose(draft,frame){
  const span=Math.max(1,Math.round(draft.duration*fps)-1);
  const t=T.MathUtils.clamp(frame/span,0,1);
  const line=draft.curve;
  const {position,rotation}=line?line.at(t):{position:world(draft.waypoints[0]),rotation:new T.Quaternion()};
  const direction=new T.Vector3(1,0,0).applyQuaternion(rotation);
  const normal=up.clone().applyQuaternion(rotation);
  return {position,direction,rotation,normal,t};
}

// A two-dimensional overlay keeps strokes and targets legible at every map zoom.
// It is intentionally outside the scene used by the camera preview.
export function flightDisplay({drafts,camera,canvas,schedule,seek}){
  const layer=$('paths'),ctx=layer.getContext('2d');
  const play=$('flightPlay'),range=$('flightSeek');
  let current=0,playing=false,since=0,span=374;
  function clock(){
    range.value=String(current);
    const seconds=(current/fps).toFixed(2);
    $('flightClock').value=seconds+' / '+((span+1)/fps)+' s';
    range.setAttribute('aria-valuetext',seconds+' 秒，第 '+(current+1)+' 帧');
  }
  function rebuild(){
    const live=drafts.filter(d=>d.generated);
    span=Math.max(375,...live.map(d=>Math.round(d.duration*fps)))-1;
    range.max=String(span);
    const key=$('tracks');
    const ids=drafts.map(d=>d.waypoints.length?d.drone:'').join(',');
    if(key.dataset.ids===ids){current=Math.min(current,span);clock();return;}
    key.dataset.ids=ids;key.replaceChildren();
    drafts.forEach((d,i)=>{
      if(!d.waypoints.length)return;
      const badge=document.createElement('span');
      badge.style.setProperty('--track',colors[i]);
      badge.dataset.index=String(i);
      badge.textContent=String(i+1).padStart(2,'0');
      key.append(badge);
    });
    if(current>span)current=span;
    clock();
  }
  function run(on){
    playing=on;
    if(on)since=performance.now()-current*1000/fps;
    play.setAttribute('aria-label',play.title=on?'暂停航线':'播放航线');
    play.querySelector('path').setAttribute('d',on?'M7 5h3v14H7zm7 0h3v14h-3z':'M7 4l13 8-13 8z');
    schedule();
  }
  function go(value,activate=true){
    current=Math.min(span,Math.max(0,value));
    clock();seek(current,activate);schedule();
  }
  play.onclick=()=>{
    if(!playing){
      if(current>=span)go(0);
      else go(current);
    }
    run(!playing);
  };
  $('flightReset').onclick=()=>{run(false);go(0);};
  range.oninput=()=>{run(false);go(range.valueAsNumber);};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)run(false);});
  function tick(now){
    if(!playing)return;
    const next=Math.max(0,Math.floor((now-since)*fps/1000));
    if(next!==current)go(next,false);
    if(next>=span)run(false);
    else schedule();
  }
  function icon(x,y,angle,color,model){
    ctx.save();ctx.translate(x,y);
    ctx.beginPath();ctx.arc(0,0,17,0,Math.PI*2);
    ctx.fillStyle='#102643';ctx.fill();
    ctx.strokeStyle='white';ctx.lineWidth=4;ctx.stroke();
    ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.stroke();
    ctx.rotate(angle);
    ctx.fillStyle='white';ctx.strokeStyle='white';ctx.lineWidth=2;
    if(/cessna|believer|vtol|tailsitter/.test(model)){
      ctx.fill(new Path2D('M12 0 Q11 -2 6 -2 L2 -2 -3 -12 -6 -12 -3 -2 -9 -1 -11 -5 -12 -5 -11 0 -12 5 -11 5 -9 1 -3 2 -6 12 -3 12 2 2 6 2 Q11 2 12 0'));
    }else if(model==='single-rotor'){
      ctx.beginPath();ctx.ellipse(2,0,7,3,0,0,Math.PI*2);ctx.fill();
      ctx.stroke(new Path2D('M-11 0H0M-10 -3V3M1 -11V11M-7 -5L9 5'));
    }else{
      ctx.stroke(new Path2D('M-6 -6L6 6M-6 6L6 -6'));
      for(const a of [-6,6])for(const b of [-6,6]){
        ctx.beginPath();ctx.arc(a,b,3.4,0,Math.PI*2);ctx.stroke();
      }
      ctx.fill(new Path2D('M5 0L-3 -3V3Z'));
    }
    ctx.fillStyle=color;ctx.fill(new Path2D('M24 0L14 -5V5Z'));
    ctx.restore();
  }
  function draw(){
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);
    if(layer.width!==Math.round(w*dpr)||layer.height!==Math.round(h*dpr)){
      layer.width=Math.round(w*dpr);layer.height=Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    camera.updateMatrixWorld();
    const project=p=>{
      const q=p.clone().project(camera);
      return q.z>1||q.z< -1||!Number.isFinite(q.x+q.y)?null:[(1+q.x)*w/2,(1-q.y)*h/2];
    };
    ctx.lineJoin='round';ctx.lineCap='round';
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold 11px "Segoe UI",sans-serif';
    const marks=[];
    drafts.forEach((draft,i)=>{
      const points=draft.waypoints;
      const color=colors[i];
      if(!points.length||points.some(p=>![p.x,p.y,p.z].every(Number.isFinite)))return;
      const line=draft.curve?.samples||points.map(world);
      let previous=false;
      ctx.beginPath();
      for(const p of line){
        const xy=project(p);
        if(xy)ctx[previous?'lineTo':'moveTo'](...xy);
        previous=!!xy;
      }
      if(!draft.generated)ctx.setLineDash([8,7]);
      for(const [stroke,width] of [['#12233e88',9],['#ffffffee',7],[color,4.5]]){
        ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();
      }
      ctx.setLineDash([]);
      points.forEach((p,j)=>{
        const xy=project(world(p));if(!xy)return;
        ctx.beginPath();ctx.arc(...xy,10,0,Math.PI*2);
        ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke();
        ctx.fillStyle='#071f37';ctx.fillText(j+1,xy[0],xy[1],18);
      });
      const {position,direction}=flightPose(draft,current);
      const a=project(position),b=project(position.clone().add(direction));
      const badge=$('tracks').querySelector('[data-index="'+i+'"]');
      const xyz=[position.x,-position.z,position.y].map(n=>n.toFixed(2)).join(', ');
      if(badge){badge.title=draft.drone+' · XYZ '+xyz+' m';badge.dataset.xyz=xyz;}
      if(a)marks.push([a[0],a[1],b?Math.atan2(b[1]-a[1],b[0]-a[0]):0,color,draft.model]);
    });
    for(const mark of marks)icon(...mark);
  }
  rebuild();
  return {draw,tick,rebuild,pause:()=>run(false),restore:value=>{run(false);go(value,false);},reset:()=>{run(false);go(0,false);},frame:()=>current};
}
