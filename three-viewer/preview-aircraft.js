import * as T from '../vendor/three.bundle.js';

// Small original shapes for standalone previews. +X is the forward flight direction.
export function previewAircraft(file){
  const id=file.replace(/^model-|\.[^.]+$/g,'');
  const group=new T.Group();
  const dark=0x233247, pearl=0xf1f5fa, blue=0x1678de, orange=0xff7627;
  const mats=new Map();
  function part(geometry,color,x,y,z){
    if(!mats.has(color))mats.set(color,new T.MeshStandardMaterial({color,roughness:.58,metalness:.18}));
    const mesh=new T.Mesh(geometry,mats.get(color));
    mesh.position.set(x,y,z);group.add(mesh);return mesh;
  }
  function box(w,h,d,c,x=0,y=0,z=0){return part(new T.BoxGeometry(w,h,d),c,x,y,z);}
  function hull(w,h,d,c,x=0,y=0,z=0){
    const body=part(new T.SphereGeometry(.5,18,10),c,x,y,z);
    body.scale.set(w,h,d);return body;
  }
  function rotor(x,y,z,r,guard=false){
    part(new T.CylinderGeometry(.052,.061,.12,12),dark,x,y,z);
    box(2*r,.017,.052,dark,x,y+.075,z).rotation.y=x+z;
    box(.05,.018,2*r,dark,x,y+.075,z).rotation.y=x+z;
    if(guard)part(new T.TorusGeometry(r+.026,.018,6,30),pearl,x,y+.067,z).rotation.x=Math.PI/2;
    hull(.105,.065,.105,x<0?orange:blue,x,y+.09,z);
  }
  if(/cessna|vtol|believer|tailsitter/.test(id)){
    const sweep=/believer|tailsitter/.test(id)?.32:.06;
    hull(1.62,.225,.235,pearl);hull(.46,.16,.193,dark,.275,.081,0);
    for(const s of [-1,1]){
      box(.375,.058,1.14,pearl,.08,.056,s*.55).rotation.y=-s*sweep;
      box(.32,.063,.115,blue,.08-.51*sweep,.056,s*1.092).rotation.y=-s*sweep;
      if(/vtol|tailsitter/.test(id)){
        box(.91,.044,.042,dark,.03,.11,s*.572);
        for(const t of [-1,1])rotor(.03+t*.426,.184,s*.572,.257);
      }
    }
    box(.24,.038,.64,pearl,-.67,.02);
    box(.196,.265,.028,blue,-.694,.13).rotation.z=.25;
    if(id==='px4-cessna')box(.019,.65,.045,dark,.833).rotation.x=.37;
  }else if(id==='single-rotor'){
    hull(1.04,.41,.38,pearl,.18);hull(.44,.315,.369,dark,.463,.021);
    box(1.03,.075,.089,blue,-.68,.047);
    box(.131,.356,.047,blue,-1.147,.16).rotation.z=.26;
    box(.031,.351,.022,dark,-1.14,.18,.061).rotation.z=.55;
    rotor(.09,.264,0,1.03);
    for(const s of [-1,1]){
      box(.88,.036,.036,dark,.1,-.27,.17*s);
      for(const x of [-.1,.31])box(.032,.166,.033,dark,x,-.203,.143*s).rotation.x=-.28*s;
    }
  }else{
    const micro=/crazyflie|micro/.test(id), n=id==='px4-omnicopter'?8:4;
    const color=id==='micro-faceted'?dark:id==='crazyflie'?blue:pearl;
    if(micro)box(.52,.14,.38,color);
    else hull(.76,.234,.355,color);
    hull(.22,.17,.192,dark,.234,-.094);
    hull(.045,.094,.094,blue,.34,-.094);
    for(let i=0;i<n;i++){
      const a=(i+.5)*2*Math.PI/n,x=Math.cos(a)*.606,z=Math.sin(a)*.606;
      box(.61,.052,.06,dark,x/2,0,z/2).rotation.y=-a;
      rotor(x,.06,z,n===8?.183:.319,micro||id==='px4-omniquad');
    }
  }
  group.name='航线预览 · '+id;
  return group;
}
