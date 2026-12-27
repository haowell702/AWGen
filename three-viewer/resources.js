export async function readSharedFile(url,progress=()=>{},cacheTag='') {
  let assetCache=null,assetKey=null;
  if(cacheTag&&'caches' in window){
    try{
      assetCache=await caches.open('awgen-map-models-v1');
      const assetURL=new URL(url,location.href);
      assetURL.searchParams.set('awgen-source',cacheTag);
      assetKey=new Request(assetURL.href,{method:'GET'});
      const cached=await assetCache.match(assetKey);
      if(cached){progress(100);return cached.blob();}
    }catch{assetCache=null;assetKey=null;}
  }
  const head=await fetch(url,{method:'HEAD',signal:AbortSignal.timeout(30000)});
  const total=Number(head.headers.get('X-File-Size')||head.headers.get('Content-Length'));
  if(!head.ok||!Number.isSafeInteger(total)||total<=0)throw Error('无法读取文件大小');
  const chunkSize=(/\/(source|video|marked)$/.test(url)?1:4)*1024*1024;
  const parts=new Array(Math.ceil(total/chunkSize));
  let next=0,received=0;
  async function download(){
    while(next<parts.length){
      const index=next++;
      const start=index*chunkSize,end=Math.min(total-1,start+chunkSize-1);
      let data;
      for(let attempt=0;attempt<3;attempt++){
        try{
          const response=await fetch(url,{
            headers:{Range:`bytes=${start}-${end}`},signal:AbortSignal.timeout(45000),
          });
          if(response.status!==206)throw Error('文件分段加载失败');
          data=await response.arrayBuffer();
          if(data.byteLength!==end-start+1)throw Error('文件分段数据不完整');
          break;
        }catch(error){
          if(attempt===2)throw error;
        }
      }
      parts[index]=data;
      received+=data.byteLength;
      progress(Math.round(100*received/total));
    }
  }
  await Promise.all(Array.from({length:4},download));
  const result=new Blob(parts);
  if(assetCache&&assetKey){
    const path=new URL(assetKey.url).pathname;
    assetCache.keys().then(keys=>Promise.all(keys.filter(key=>new URL(key.url).pathname===path&&key.url!==assetKey.url).map(key=>assetCache.delete(key)))).catch(()=>{});
    assetCache.put(assetKey,new Response(result,{headers:{'Content-Type':'application/octet-stream'}})).catch(()=>{});
  }
  return result;
}
