// Pages serves the map without a backend. A private link binds ONE tab to ONE station.
export const pages=!!document.querySelector('meta[name="awgen-static"]');
export const local=!pages&&['127.0.0.1','localhost'].includes(location.hostname);
const slot='awgenStation:'+new URL('.',document.baseURI).pathname;
const keyOK=k=>typeof k==='string'&&/^[A-Za-z0-9_-]{43}$/.test(k);
const hostOK=h=>typeof h==='string'&&/^[a-z0-9-]{1,63}\.tunnelmole\.net$/.test(h);
const fragment=new URLSearchParams(location.hash.slice(1));
function store(pair){
  if(!pair)sessionStorage.removeItem(slot);
  else sessionStorage.setItem(slot,JSON.stringify(pair));
}
function read(){
  try{
    const pair=JSON.parse(sessionStorage.getItem(slot));
    if(pair&&hostOK(pair.host)&&keyOK(pair.key))return pair;
  }catch{}
  return null;
}
function fromLink(link){
  const data=new URLSearchParams(link.hash.slice(1));
  const host=link.origin===location.origin?data.get('via'):link.hostname;
  const key=data.get('edit');
  if(link.protocol!=='https:'||link.username||link.password||link.port||
     !hostOK(host)||!keyOK(key))throw Error('请粘贴工作站复制的完整公网编辑链接');
  return {host,key};
}
let pair=pages?read():null;
export let invalidInvite=false;
if(fragment.has('edit')||fragment.has('via')){
  const link=new URL(location.href);
  history.replaceState(null,'',location.pathname+location.search);
  if(pages){
    try{pair=fromLink(link);}
    catch{invalidInvite=true;pair=null;}
    store(pair);
  }else if(!local){
    const key=fragment.get('edit');
    if(keyOK(key))sessionStorage.setItem('awgenEditor',key);
    else{invalidInvite=true;sessionStorage.removeItem('awgenEditor');}
  }
}
export const station=pages?(pair?'https://'+pair.host:''):location.origin;
export const editorKey=local?null:pages?pair?.key:sessionStorage.getItem('awgenEditor');
export function connect(value){
  let link;
  try{link=new URL(value.trim());}catch{throw Error('请粘贴工作站复制的完整公网编辑链接');}
  store(fromLink(link));
}
export function disconnect(){store(null);}

// Entering an invitation in the address bar of an already open map may only
// change the hash. Reinitialize before sending any requests with new permissions.
window.addEventListener('hashchange',()=>{
  const next=new URLSearchParams(location.hash.slice(1));
  if(next.has('edit')||next.has('via'))location.reload();
});
