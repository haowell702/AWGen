import { readSharedFile } from './resources.js?v=air1227c';
import {pages,local,station,editorKey,invalidInvite} from './station.js?v=pages2';
const $=id=>{
  const el=document.getElementById(id);
  if(!el){
    const hint=document.getElementById('progressText');
    if(hint)hint.textContent='AWGen 页面文件版本不一致，正在阻止不完整初始化。请强制刷新网页后重试。';
    throw new Error('AWGen 页面与脚本版本不一致，缺少界面元素 '+id+'。请强制刷新网页。');
  }
  return el;
};
const base=station+'/studio';
async function request(path,body,headers){
  // Remote reads may queue behind a large GLB transfer. Never replay a write.
  const retry=!local&&!body;
  const timeout=path==='/invite'?105000:local?20000:body?60000:25000;
  for(let attempt=0;attempt<2;attempt++){
    try{
      const res=await fetch(base+path,{cache:'no-store',redirect:'error',headers,credentials:'omit',
        signal:AbortSignal.timeout(timeout),priority:'high',
        ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
      if(retry&&!attempt&&[502,504].includes(res.status)){
        await res.body?.cancel();
      }else{
        if(!res.headers.get('content-type')?.includes('application/json'))throw Error(local?
          '本机生成服务未启动，请运行地图启动脚本。':'工作站连接中断，请获取新的编辑链接。');
        return [res,await res.json()];
      }
    }catch(error){
      if(!retry||attempt||!(error instanceof TypeError||error.name==='TimeoutError')){
        if(body&&!local&&(error instanceof TypeError||error.name==='TimeoutError'))
          throw Error('未收到工作站回执，请先核对任务状态，避免重复提交。');
        throw error;
      }
    }
    await new Promise(done=>setTimeout(done,500));
  }
}
export const studioApi=async(path,body)=>{
  if(!station)throw Error('请在输出面板连接工作站');
  const headers=editorKey?{'X-AWGen-Editor':editorKey}:{};
  if(body)headers['Content-Type']='application/json';
  const [res,data]=await request(path,body,headers);
  if(data&&typeof data==='object')for(const key of ['error','message'])if(typeof data[key]==='string')data[key]=data[key].replace(/blender/ig,'建模软件').replace(/wan(?:2\.1)?/ig,'视频渲染器');
  if(!res.ok)throw Object.assign(Error(data.error||'生成请求失败'),{status:res.status});
  return data;
};
const pad=v=>String(v).padStart(2,'0');
const LEGACY_FPS=30, LEGACY_FRAMES=450, FPS=25, FRAMES=375;
const api=studioApi;
export function videoDesk({sceneName,message,snapshot,onDraft,onAccess,onBusy,onSynced,onPlayback}) {
  const movie=$('movie'), rawMovie=$('rawMovie'), view=$('annotated'), ctx=view.getContext('2d');
  if(!local)for(const id of ['sourceLink','renderLink','markedLink','jsonLink']){
    const link=$(id);
    link.onclick=async event=>{
      event.preventDefault();
      if(link.getAttribute('aria-busy')==='true')return;
      const url=link.href,name=link.download;
      link.setAttribute('aria-busy','true');
      try{
        message('正在准备下载…',false,0);
        const blob=await readSharedFile(url,percent=>message('正在下载文件 · '+percent+'%',false,0));
        const objectURL=URL.createObjectURL(blob),download=document.createElement('a');
        download.href=objectURL;download.download=name;download.hidden=true;
        document.body.append(download);download.click();download.remove();
        setTimeout(()=>URL.revokeObjectURL(objectURL),60000);
        message('文件下载已准备完成。');
      }catch(error){message(error.message,true,5000);}
      finally{link.removeAttribute('aria-busy');}
    };
  }
  if(pages)for(const video of [movie,rawMovie])video.crossOrigin='anonymous';
  let shown='',live=true,boxes=null,task='',revision=0,stillURL='',frame=0,fps=FPS,frameCount=FRAMES,loaded=false;
  const jobs=new Map();
  let playing=false, playRevision=0;
  const players=[movie,rawMovie];
  function resetDetection(msg){
    boxes=null;
    ctx.clearRect(0,0,view.width,view.height);
    $('waitDetection').hidden=false;
    $('waitDetection').querySelector('span').textContent=msg;
    $('detTag').textContent='物体框';
    $('detTag').classList.remove('good');
  }
  function switchView(which,label) {
    live=which==='draft';
    for(const f of ['draft','still'])$(f).hidden=f!==which;
    movie.hidden=rawMovie.hidden=which!=='movie';
    $('waitRender').hidden=which==='movie';
    $('guide').hidden=!live;
    $('filmTag').textContent=label;
    $('filmTag').classList.toggle('good',!live);
    $('renderTag').textContent=which==='movie'?'已生成':'分材质';
    $('renderTag').classList.toggle('good',which==='movie');
    $('transport').hidden=which!=='movie';
  }
  function draft(){
    revision++;
    if(stillURL){URL.revokeObjectURL(stillURL);stillURL='';}
    pause();
    shown='';
    switchView('draft','实时取景');
    if(!task)$('progressNote').textContent='15 秒 · 25 fps';
    resetDetection('等待标注');
  }
  function still(blob){
    draft();stillURL=URL.createObjectURL(blob);
    $('still').src=stillURL;switchView('still','建模软件预览');
  }
  function draw(time) {
    if(!shown||movie.readyState<2||movie.seeking)return;
    frame=Math.max(0,Math.min(frameCount-1,Math.floor(time*fps+1e-4)));
    $('scrub').value=frame;
    $('clock').textContent='00:'+pad(Math.floor(frame/fps))+' / 00:15';
    $('timecode').textContent='00:'+pad(Math.floor(frame/fps))+':'+pad(frame%fps);
    if(playing&&!rawMovie.seeking&&rawMovie.readyState>=2){
      const drift=rawMovie.currentTime-movie.currentTime;
      if(Math.abs(drift)>1.5/fps)rawMovie.currentTime=movie.currentTime;
      rawMovie.playbackRate=Math.abs(drift)<.012?1:(drift>0?.96:1.04);
    }
    if(!boxes)return;
    ctx.drawImage(movie,0,0,view.width,view.height);
    const list=boxes.frames[frame];
    $('detTag').textContent=list.length+' 个目标';
    $('detTag').classList.toggle('good',list.length>0);
    ctx.lineWidth=2;
    ctx.font='600 15px "Segoe UI",sans-serif';
    for(const [x,y,x2,y2,index] of list){
      const target=boxes.targets[index],i=target.route;
      const suffix=target.id.startsWith('extra-')?'S'+target.id.split('-').at(-1):target.id.split('_').at(-1);
      const text='UAV '+(i==null?suffix:pad(i+1));
      const w=ctx.measureText(text).width+12,tx=Math.min(x,832-w),ty=y>=22?y-22:Math.min(y2,458);
      ctx.strokeStyle=ctx.fillStyle=['#0094ff','#ff7a18'][i]||'#42e5ae';
      const tiny=Math.max(x2-x,y2-y)<6;
      ctx.lineWidth=tiny?1:2;
      ctx.strokeRect(x,y,x2-x,y2-y);
      if(tiny)continue;
      ctx.fillRect(tx,ty,w,22);ctx.fillStyle='#08162a';ctx.fillText(text,tx+6,ty+16);
    }
    view.dataset.frame=String(frame);
    $('waitDetection').hidden=true;
  }
  if(movie.requestVideoFrameCallback){
    function frameReady(now,data){
      draw(data.mediaTime);movie.requestVideoFrameCallback(frameReady);
    }
    movie.requestVideoFrameCallback(frameReady);
  }else movie.ontimeupdate=()=>draw(movie.currentTime);
  movie.onloadeddata=movie.onseeked=()=>draw(movie.currentTime);
  function playState(){
    $('play').innerHTML=!playing?'<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg>':'<svg viewBox="0 0 24 24"><path d="M8 5v14m8-14v14" stroke-width="3"/></svg>';
  }
  function pause(){
    playing=false;
    playRevision++;
    for(const video of players){video.pause();video.playbackRate=1;}
    if(shown&&rawMovie.readyState>=1&&movie.readyState>=1&&Math.abs(rawMovie.currentTime-movie.currentTime)>.001){
      rawMovie.currentTime=movie.currentTime;
    }
    playState();
  }
  async function play(){
    if(!shown)return;
    if(movie.ended||rawMovie.ended)for(const video of players)video.currentTime=0;
    const token=++playRevision;
    playing=true;playState();
    if(players.some(el=>el.readyState<3))return;
    try{await Promise.all(players.map(video=>video.play()));}
    catch(error){if(token===playRevision&&error.name!=='AbortError'){pause();if(error.name!=='NotAllowedError')message('视频载入中断，请重新播放。',true);}}
  }
  for(const video of players){
    video.onerror=()=>{if(shown){pause();message('视频载入失败，可在输出栏下载。',true);}};
    video.onwaiting=()=>{
      if(playing&&!video.seeking)for(const other of players)if(other!==video)other.pause();
    };
    video.oncanplay=()=>{
      if(playing&&players.every(el=>el.readyState>=3)&&players.some(el=>el.paused&&!el.ended))play();
    };
  }
  movie.onended=()=>{if(playing){pause();for(const video of players)video.currentTime=0;play();}};
  $('play').onclick=()=>playing?pause():play();
  $('scrub').oninput=()=>{
    pause();
    const time=($('scrub').valueAsNumber+.01)/fps;
    for(const video of players)video.currentTime=time;
    draw(time);
  };
  $('showDraft').onclick=()=>{draft();onDraft();};
  const belongs=job=>(job.scene||'北航 · 学院路校区')===sceneName||
    (sceneName==='北航 · 学院路校区｜纯景展示'&&(!job.scene||job.scene==='北航 · 学院路校区'));
  const taskKey='awgenTask:'+sceneName;
  const tracked=new Set((sessionStorage.getItem(taskKey)||'').split(',').filter(id=>/^[0-9a-f]{32}$/.test(id)));
  let sending=false;
  function history(jobsList){
    const sel=$('history'),before=sel.value;
    sel.replaceChildren();
    for(const job of jobsList){
      if(!belongs(job)||job.stage!=='done')continue;
      jobs.set(job.id,job);
      const date=new Date(job.started*1000);
      sel.add(new Option(pad(date.getMonth()+1)+'/'+pad(date.getDate())+' '+pad(date.getHours())+':'+pad(date.getMinutes())+' · '+job.name,job.id));
    }
    if(jobs.has(before))sel.value=before;
    $('loadResult').disabled=!sel.options.length;
    $('loadParams').disabled=!local||!sel.value;
    if(!sel.options.length)sel.add(new Option('暂无历史视频',''));
    sel.onchange=()=>{$('loadParams').disabled=!local||!sel.value;};
  }
  function downloads(job,available){
    const path=base+'/jobs/'+job.id+'/';
    for(const [id,kind,suffix] of [
      ['sourceLink','source','-建模软件直出.mp4'],['renderLink','video','-视频渲染器.mp4'],
      ['markedLink','marked','-低空目标检测结果.mp4'],['jsonLink','boxes','-低空目标检测结果.json']
    ]){
      $(id).hidden=!available&&['marked','boxes'].includes(kind);
      $(id).href=path+kind;$(id).download=job.prefix+suffix;
    }
    $('downloads').hidden=false;
  }
  async function showResult(job,label='历史成片',autoplay=true){
    if(!job)return;
    const token=++revision,path='/jobs/'+job.id;
    const info=await api(path+'/summary');
    const hasBoxes=job.stage==='done'&&info.annotation==='visible-matte-v1';
    let det=null;
    if(hasBoxes){
      try{
        det=await api(path+'/boxes');
        if(det.format!=='visible-matte-v1'||det.frames?.length!==FRAMES||det.fps!==FPS)throw Error('标注帧与视频不匹配');
      }catch(e){det=null;message(e.message,true);}
    }
    if(token!==revision)return;
    pause();
    frameCount=det?.frames.length||(job.total_frames===FRAMES?FRAMES:LEGACY_FRAMES);
    fps=det?.fps||(frameCount===FRAMES?FPS:LEGACY_FPS);
    $('scrub').max=String(frameCount-1);
    if(!task)$('progressNote').textContent='15 秒 · '+fps+' fps';
    onPlayback();shown=job.id;
    switchView('movie',label);
    $('shotName').textContent=job.prefix.split('-片段').pop().replace(/-[0-9a-f]{8}$/,'').replace('-',' · ');
    $('shotInfo').textContent=(job.name.startsWith('TD20_')?'CAM '+job.name.slice(5,7):job.name)+' · '+frameCount+' 帧';
    const onboard=info.output_camera&&info.output_camera!=='ground';
    if(onboard){
      $('shotName').textContent=info.output_camera+' · 机载相机';
      $('shotInfo').textContent='沿航向拍摄';
    }
    const lens=(onboard?job.onboard_lens:info.values?.lens)||Number(job.name.split('_').at(-1)?.replace('mm',''));
    $('shotLens').textContent=lens?lens+' mm':'832 × 480';
    resetDetection(job.stage!=='done'?'正在标注':hasBoxes?'正在载入标注':'历史视频没有可见目标遮罩');
    if(!det&&job.stage==='done')$('detTag').textContent='暂无标注';
    boxes=det;downloads(job,!!det);
    rawMovie.src=base+path+'/source';
    movie.src=base+path+'/video';
    for(const video of players)video.load();
    if(autoplay)play();
  }
  $('loadResult').onclick=()=>showResult(jobs.get($('history').value)).catch(e=>message(e.message,true));
  function updateProgress(job){
    const {stage,frames}=job;
    const stages=['blender','wan','annotate'];
    const idx=stages.indexOf(stage);
    const completed=stage==='done'||stage==='synced';
    const total=job.total_frames||LEGACY_FRAMES;
    const fraction=(idx>=0?[0,.62,.94][idx]+frames/total*[.62,.32,.06][idx]:completed?1:0);
    $('runBar').style.width=fraction*100+'%';
    $('progressNum').textContent=idx<0?(completed?'100%':''):Math.floor(fraction*100)+'%';
    $('progressNote').classList.toggle('error',stage==='failed');
    $('progressNote').textContent=job.message||['建模软件','视频渲染器','低空目标检测结果'][idx]+' · '+frames+' / '+total+' 帧';
    if(live)$('renderTag').textContent=idx===1?'渲染中':'分材质';
  }
  function running(){
    if(tracked.size)sessionStorage.setItem(taskKey,[...tracked].join(','));
    else sessionStorage.removeItem(taskKey);
    $('generate').disabled=sending||!loaded;
    $('generate').lastChild.textContent=sending?'提交中…':tracked.size?'再提交一个视频':'开始生成';
    $('queueInfo').textContent=tracked.size>1?'本页跟踪 '+tracked.size+' 个任务，正在显示最早提交的任务。':'';
    onBusy(sending);
    const next=tracked.values().next().value||'';
    if(task===next)return;
    task=next;
    $('cancel').hidden=!local||!task;
    $('cancel').disabled=false;
    if(task)watch(task);
  }
  async function watch(id){
    if(task!==id)return;
    try{
      const job=await api('/jobs/'+id);
      if(task!==id)return;
      updateProgress(job);
      if(job.project&&$('syncReceipt').dataset.job!==job.id){
        $('syncReceipt').dataset.job=job.id;
        $('syncReceipt').textContent='已另存 '+job.project;
        onSynced();
      }
      if(['done','failed','cancelled','synced'].includes(job.stage)){
        if(job.stage==='done'){
          const all=await api('/jobs');
          history(all.jobs);
          try{await showResult(job,'已生成');}
          catch{message('视频已生成，可在历史视频中重新打开。',true);}
        } else if(job.stage==='synced'){
          message(job.message,false,7000);
        } else {
          resetDetection('等待新任务');
          message(job.message,job.stage==='failed',6000);
        }
        tracked.delete(id);
        running();
        return;
      }
      if(local&&job.video&&shown!==id)await showResult(job,'已生成');
    }catch(error){
      if([403,404].includes(error.status)){
        tracked.delete(id);
        if(error.status===403){tracked.clear();loaded=false;onAccess(false);}
        running();$('progressNote').textContent=error.message;return;
      }
      if(!task){message(error.message,true);return;}
      $('progressNote').textContent='正在重新连接本机生成服务…';
    }
    setTimeout(()=>watch(id),1300);
  }
  async function submit(syncOnly=false){
    if(sending||!loaded)return;
    sending=true;
    running();
    try{
      const data=snapshot(syncOnly);
      const job=await api(syncOnly?'/sync':'/jobs',data);
      tracked.add(job.id);
      if(!syncOnly){draft();onDraft();}
      $('syncReceipt').textContent='';
      if(!task)updateProgress(job);
      message(job.ahead?job.message:syncOnly?'工作站已接收同步请求。':'视频任务已提交，完成后会自动显示成片。');
    }catch(e){
      if(e.status===403){loaded=false;onAccess(false);}
      message(e.message,true,5000);
    }finally{sending=false;running();}
  }
  $('generate').onclick=()=>submit(false);
  $('syncProposal').onclick=()=>submit(true);
  if(local){
    const panel=$('stationQueue'),rows=$('queueRows');
    panel.hidden=false;
    const summary=panel.querySelector('summary');
    function showStage(job,box){
      const label=document.createElement('p');
      const total=job.total_frames||LEGACY_FRAMES;
      const frames=Math.max(0,Math.min(total,job.frames||0));
      const stage={blender:'建模软件',wan:'视频渲染器',annotate:'低空目标检测结果'}[job.stage];
      box.append(label);
      if(!stage){label.textContent=job.message||'正在准备';return;}
      const percent=Math.floor(frames*100/total);
      label.textContent=(stage+' · '+frames+' / '+total+' 帧')+' · '+percent+'%';
      const bar=document.createElement('progress');
      bar.max=total;bar.value=frames;bar.setAttribute('aria-label',stage+'阶段进度');
      box.append(bar);
      if(job.message&&!label.textContent.includes(job.message)){
        const note=document.createElement('p');note.textContent=job.message;box.append(note);
      }
    }
    let timer,refreshing=false;
    async function refreshQueue(){
      clearTimeout(timer);
      if(refreshing||!panel.open||panel.closest('section').hidden||document.hidden)return;
      refreshing=true;
      try{
        const queue=await api('/queue');
        summary.textContent='工作站任务队列 · '+(queue.length?'1 执行中 · '+(queue.length-1)+' 等待':'空闲');
        rows.textContent=queue.length?'':'暂无任务';
        for(const [index,job] of queue.entries()){
          const row=document.createElement('div'),button=document.createElement('button');
          const box=document.createElement('div'),title=document.createElement('strong'),info=document.createElement('p');
          title.textContent=(index?'等待 '+index:'执行中')+' · '+(job.sync_only?'同步':'视频')+' · '+job.scene;
          info.textContent=job.name+' · '+job.id.slice(0,6);
          box.append(title,info);
          if(!index)showStage(job,box);
          row.append(box);
          button.textContent='取消';
          button.onclick=async()=>{
            button.disabled=true;
            try{await api('/cancel',{id:job.id,waitingOnly:index>0});}
            catch(e){message(e.message,true);}
            refreshQueue();
          };
          row.append(button);rows.append(row);
        }
      }catch(e){summary.textContent='工作站任务队列 · 获取失败';rows.textContent=e.message;}
      finally{refreshing=false;timer=setTimeout(refreshQueue,2500);}
    }
    panel.ontoggle=refreshQueue;
    new MutationObserver(refreshQueue).observe(panel.closest('section'),{attributes:true,attributeFilter:['hidden']});
    refreshQueue();
    $('outputTab').addEventListener('click',refreshQueue);
    document.addEventListener('visibilitychange',refreshQueue);
  }
  $('cancel').onclick=async()=>{
    if(!task)return;
    $('cancel').disabled=true;
    try{await api('/cancel',{id:task});}catch(e){message(e.message,true);$('cancel').disabled=false;}
  };
  async function start(){
    if(pages&&!station){
      history([]);onAccess(false);
      $('connection').textContent='网页预览';
      $('progressNote').textContent='输出 · 可连接工作站';
      $('stationNote').textContent=invalidInvite?'链接不完整，请重新粘贴编辑链接。':'';
      return;
    }
    try{
      const list=await api('/jobs');
      if(local&&list.pages){
        const button=$('copyPages');
        button.dataset.url=list.pages;
        button.hidden=false;
      }
      history(list.jobs);loaded=!!list.editor;
      onAccess(loaded);
      $('connection').textContent=local?'本机在线':loaded?'远程编辑':'共享预览';$('connection').classList.add('online');
      if(!loaded)tracked.clear();
      if(local&&!tracked.size&&list.active&&list.jobs.some(j=>j.id===list.active&&belongs(j)))tracked.add(list.active);
      running();
      if(task)return;
      $('loadParams').disabled=!local||!$('history').value;
      if(!loaded){
        const note=editorKey||invalidInvite?'编辑授权已失效，请重新获取链接':'共享预览 · 请使用编辑链接操作工作站';
        $('progressNote').textContent=note;
        if(pages)$('stationNote').textContent=note;
      }else if(pages)$('stationNote').textContent='工作站已连接';
    }catch(e){
      if(loaded){message(e.message,true);return;}
      $('connection').textContent='未连接';
      if(pages){
        history([]);onAccess(false);
        $('connection').textContent='网页预览';
        $('stationNote').textContent='工作站暂不可用，请重试或粘贴新的编辑链接。当前草稿保留。';
        $('progressNote').textContent='工作站离线 · 可继续预览';
        return;
      }
      $('progressNote').textContent=local?'等待本机服务 · 请运行启动地图.cmd':'共享预览连接暂时中断，正在重试…';
      setTimeout(start,5000);
    }
  }
  return {start,draft,still,isDraft:()=>live,loadResult:id=>showResult(jobs.get(id))};
}
