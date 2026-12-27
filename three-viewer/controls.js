import * as T from '../vendor/three.bundle.js';

// Visible up/down buttons complement keyboard arrows. Dispatch the same events as typing.
export function stepper(input){
  if(input.closest('.stepper'))return;
  const box=document.createElement('span');
  box.className='stepper';
  input.replaceWith(box);
  box.append(input);
  const label=input.getAttribute('aria-label')||input.closest('label')?.firstChild.textContent.trim()||input.id;
  input.setAttribute('aria-label',label);
  const group=document.createElement('span');
  group.className='arrows';
  for(const direction of [1,-1]){
    const btn=document.createElement('button');
    btn.type='button';
    btn.setAttribute('aria-label',(direction>0?'增大':'减小')+label);
    btn.title=(direction>0?'增加 ':'减少 ')+(input.step||1);
    btn.innerHTML='<svg viewBox="0 0 16 10"><path d="'+(direction>0?'M4 7L8 3L12 7':'M4 3L8 7L12 3')+'"/></svg>';
    function bump(){
      if(input.disabled||input.readOnly)return;
      const number=input.valueAsNumber;
      const value=(Number.isFinite(number)?number:0)+direction*Number(input.step||1);
      const next=Math.min(input.max===''?Infinity:+input.max,Math.max(input.min===''?-Infinity:+input.min,value));
      input.value=String(+next.toFixed(5));
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    }
    let timer,repeated=false;
    function stop(){clearInterval(timer);clearTimeout(timer);}
    btn.onpointerdown=e=>{
      if(e.button!==0)return;
      repeated=false;
      btn.setPointerCapture(e.pointerId);
      timer=setTimeout(()=>{repeated=true;bump();timer=setInterval(bump,105);},410);
    };
    btn.onpointerup=btn.onpointercancel=btn.onlostpointercapture=stop;
    btn.onclick=e=>{e.preventDefault();if(!repeated||e.detail===0)bump();repeated=false;};
    group.append(btn);
  }
  box.append(group);
}

// Index only the stationary terrain/building batches. Trees, helpers and aircraft are not roofs.
export function placementSurfaces(root,site){
  root.updateWorldMatrix(true,true);
  const surfaces=[];
  const doubles=new T.MeshBasicMaterial({side:T.DoubleSide});
  root.traverseVisible(obj=>{
    if(!obj.isMesh||obj.isInstancedMesh||!/^(Campus_|Site_|Terrain)/i.test(obj.name))return;
    const mesh=new T.Mesh(obj.geometry,doubles);
    mesh.matrixWorld.copy(obj.matrixWorld);
    if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
    const box=mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
    surfaces.push({mesh,box,terrain:obj.name.startsWith('Terrain')});
  });
  // A small local grid is built only for the batches used for placement. Repeated
  // mouse drags and numeric steps query nearby triangles without rescanning the city.
  function indexBatch(batch){
    const g=batch.mesh.geometry,p=g.attributes.position,index=g.index?.array;
    const xyz=new Float32Array(p.count*3),v=new T.Vector3();
    const bins=new Map(),wide=[];
    const cell=site==='forest'?4:10;
    for(let i=0;i<p.count;i++)v.fromBufferAttribute(p,i).applyMatrix4(batch.mesh.matrixWorld).toArray(xyz,i*3);
    const total=index?index.length:p.count;
    for(let k=0;k<total;k+=3){
      const a=(index?index[k]:k)*3,b=(index?index[k+1]:k+1)*3,c=(index?index[k+2]:k+2)*3;
      const x0=Math.floor(Math.min(xyz[a],xyz[b],xyz[c])/cell),x1=Math.floor(Math.max(xyz[a],xyz[b],xyz[c])/cell);
      const z0=Math.floor(Math.min(xyz[a+2],xyz[b+2],xyz[c+2])/cell),z1=Math.floor(Math.max(xyz[a+2],xyz[b+2],xyz[c+2])/cell);
      if((x1-x0+1)*(z1-z0+1)>128){wide.push(k);continue;}
      for(let i=x0;i<=x1;i++)for(let j=z0;j<=z1;j++){
        const key=i*65536+j;
        let bucket=bins.get(key);
        if(!bucket)bins.set(key,bucket=[]);
        bucket.push(k);
      }
    }
    const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),hit=new T.Vector3();
    const ray=new T.Ray(new T.Vector3(),new T.Vector3(0,-1,0));
    batch.height=(x,z)=>{
      let y=-Infinity;
      ray.origin.set(x,batch.box.max.y+1,z);
      const local=bins.get(Math.floor(x/cell)*65536+Math.floor(z/cell));
      for(const list of [local,wide])if(list)for(const k of list){
        a.fromArray(xyz,(index?index[k]:k)*3);
        b.fromArray(xyz,(index?index[k+1]:k+1)*3);
        c.fromArray(xyz,(index?index[k+2]:k+2)*3);
        if(ray.intersectTriangle(a,b,c,false,hit))y=Math.max(y,hit.y);
      }
      return y;
    };
  }
  function height(x,z,terrainOnly=false){
    let y=-Infinity;
    for(const item of surfaces){
      const {min,max}=item.box;
      if((terrainOnly&&!item.terrain)||x<min.x||x>max.x||z<min.z||z>max.z||max.y<y)continue;
      if(!item.height)indexBatch(item);
      y=Math.max(y,item.height(x,z));
    }
    return Number.isFinite(y)?y:null;
  }
  function surface(x,z){
    const center=height(x,z);
    if(center==null)return null;
    const r=.18;
    const top=Math.max(center,...[[r,0],[-r,0],[0,r],[0,-r]].map(([a,b])=>height(x+a,z+b)??center));
    return {base:center,min:top+.2,eye:Math.max(top+.2,center+1.6)};
  }
  function pick(event,canvas,camera){
    const rect=canvas.getBoundingClientRect(),caster=new T.Raycaster();
    const mouse=new T.Vector2((event.clientX-rect.left)*2/rect.width-1,1-(event.clientY-rect.top)*2/rect.height);
    camera.updateMatrixWorld(true);
    caster.setFromCamera(mouse,camera);
    const flat=caster.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),0),new T.Vector3());
    if(flat&&caster.ray.direction.y<-.94){
      // Iterate on the actual surface elevation to remove parallax in perspective top view.
      let p=flat;
      for(let i=0;i<5;i++){
        const y=height(p.x,p.z);
        if(y===null)break;
        if(Math.abs(p.y-y)<.01)return p;
        p=caster.ray.at((y-caster.ray.origin.y)/caster.ray.direction.y,new T.Vector3());
      }
    }
    return caster.intersectObjects(surfaces.map(item=>item.mesh),false)[0]?.point;
  }
  return {surface,pick,ground:(x,z)=>site==='forest'?height(x,z,true)??0:0};
}
