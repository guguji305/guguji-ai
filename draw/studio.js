'use strict';
const el = id => document.getElementById(id);
const sample = {
  src:el('picture').getAttribute('src'), alt:el('picture').alt,
  title:el('caption').textContent, prompt:el('details').textContent
};
const endpoint = 'https://guguji-paint-desk.vercel.app/api/wire';
const storageKey = 'guguji-studio-owner';
const keyFormat = /^[A-Za-z0-9_-]{40,80}$/;
const pendingStates = new Set(['submitting','running','waiting','review']);
const labels = {submitting:'正在提交', running:'云端绘图中', waiting:'等待节点回传', review:'待核对', done:'已存云端', failed:'任务失败', stopped:'已停止'};
const jobs = new Map();
let owner = localStorage.getItem(storageKey) || '';
let selected = '', index = 0, next = null, refreshing = false, changing = false, imageVersion = 0;
let currentImage = '', currentImageAt = 0;
let mode='draw', prepared=false, draftJob='';
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has('connect')) {
  const code = fragment.get('connect');
  history.replaceState(null, '', location.pathname + location.search);
  if (keyFormat.test(code)) { owner = code; localStorage.setItem(storageKey, owner); }
}

async function api(op, params = {}, body) {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({op, ...params});
  const headers = {Authorization:'Bearer ' + owner};
  const options = {headers, credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(65000)};
  if (body) { headers['Content-Type']='application/json'; options.method='POST'; options.body=JSON.stringify(body); }
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || '云端暂时无法连接'), {status:response.status});
  return data;
}
function message(error) { return error instanceof TypeError ? '网络连接中断，请刷新核对任务。' : error.message; }
function state(job) {
  if(job.kind==='write'&&job.status==='done')return '提示词已完成';
  if(job.kind==='write'&&job.status==='running')return '正在写提示词';
  if(job.status==='done'&&job.synced)return '已存 D 盘';
  if(job.stopAfterCurrent&&pendingStates.has(job.status))return '本批完成后停止';
  return labels[job.status] || job.status;
}
function progress(job) {
  if(job.kind==='write')return '写提示词';
  return job.series ? '已出 '+job.images.length+' / '+job.count+' 张' : job.count+' 张';
}
function date(t) { return new Date(t).toLocaleString('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function clearPrivate() {
  jobs.clear(); selected=''; index=0; next=null; currentImage=''; imageVersion++;
  el('full').removeAttribute('src'); el('manualurl').value=''; el('manualurl').hidden=true;
  el('manualmsg').textContent=''; el('feedback').textContent='';
  draftJob='';el('draftText').value='';el('draftNote').textContent='';
}
function pairing() {
  el('logout').hidden = !owner; el('pairmsg').textContent=''; el('key').value=''; el('pair').showModal();
}
function list() {
  el('connect').textContent = owner ? '画室连接' : '连接画室';
  const host=el('jobs'); host.replaceChildren();
  const sorted=[...jobs.values()].sort((a,b) => b.created-a.created);
  if (!sorted.length) {
    const empty=document.createElement('p'); empty.className='empty';
    empty.textContent=owner?'还没有绘图任务。':'连接私人画室后，可以查看任务和成图。'; host.append(empty);
  }
  for (const job of sorted) {
    const row=document.createElement('button'), info=document.createElement('div');
    const name=document.createElement('strong'), meta=document.createElement('small'), tag=document.createElement('span');
    row.className='job'; row.setAttribute('aria-pressed',String(job.id===selected));
    name.textContent=job.prompt; meta.textContent=date(job.created)+' · '+progress(job);
    tag.className='status '+job.status; tag.textContent=state(job);
    row.onclick=() => { selected=job.id; index=0; setMode(job.kind==='write'?'write':'draw',false); list(); preview(); };
    info.append(name,meta); row.append(info,tag); host.append(row);
  }
  el('more').hidden=!next;
}
async function preview() {
  const version=++imageVersion, job=jobs.get(selected), hasImage=!!job?.images?.length;
  const writing=job?.kind==='write'||(!job&&mode==='write');
  el('draftPanel').hidden=!writing;el('pictureFigure').hidden=writing;el('large').hidden=writing;
  if(writing){
    if(draftJob!==(job?.id||'')||(!el('draftText').value&&job?.draft)){
      draftJob=job?.id||'';el('draftText').value=job?.draft||'';
    }
    el('draftNote').textContent=job?job.note||state(job):'输入画面想法后，点「生成提示词」。';
    el('copyDraft').disabled=el('useDraft').disabled=!el('draftText').value.trim();
    el('stopSeries').hidden=true;return;
  }
  el('mat').classList.toggle('sample', !job); el('picbar').hidden=!hasImage;
  el('waiting').hidden=!job||hasImage;
  el('large').disabled=!!job&&!hasImage;
  el('stopSeries').hidden=!(job?.series&&pendingStates.has(job.status)&&!job.stopAfterCurrent);
  el('manualurl').hidden=true; el('manualurl').value='';
  if (!job) {
    currentImage=''; el('picture').src=sample.src; el('picture').hidden=false;
    el('picture').alt=sample.alt;
    el('picturestate').textContent='示例作品'; el('caption').textContent=sample.title;
    el('details').textContent=sample.prompt; return;
  }
  el('caption').textContent=job.prompt; el('picturestate').textContent=state(job);
  const pic=job.images?.[index];
  el('details').textContent=pic ? pic.width+' × '+pic.height+' · PNG · '+progress(job)+(job.status==='failed'?' · '+job.note:'') : job.note||state(job);
  el('waitTitle').textContent=state(job); el('waitNote').textContent=[progress(job),job.note].filter(Boolean).join(' · ');
  if (!pic) { currentImage=''; el('picture').hidden=true; el('picture').removeAttribute('src'); return; }
  const imageKey=job.id+'/'+index;
  el('position').textContent=(index+1)+' / '+job.images.length;
  el('prev').disabled=index===0; el('next').disabled=index===job.images.length-1;
  if (imageKey===currentImage && Date.now()-currentImageAt<25*60000) return;
  currentImage='';
  el('picture').hidden=true; el('large').disabled=true;
  try {
    const {url}=await api('asset',{id:job.id,index});
    if (version!==imageVersion) return;
    el('picture').src=url; el('picture').alt=job.prompt; el('picture').hidden=false;
    el('large').disabled=false; currentImage=imageKey; currentImageAt=Date.now();
  } catch(error) { if(version===imageVersion) el('details').textContent=message(error); }
}
async function refresh(more=false) {
  if (!owner||refreshing||changing) return;
  refreshing=true; const identity=owner;
  try {
    const page=await api('gallery',more&&next?{cursor:next}:{});
    if(owner!==identity)return;
    for(const job of page.jobs) jobs.set(job.id,job);
    if(more||!next||jobs.size<=page.jobs.length) next=page.next;
    const active=[...jobs.values()].filter(j=>pendingStates.has(j.status));
    for(const job of active) {
      const {job:latest}=await api('status',{id:job.id});
      if(owner!==identity)return;
      jobs.set(job.id,latest);
    }
    if(!selected) selected=page.jobs.find(job=>(job.kind==='write')===(mode==='write')&&['running','submitting'].includes(job.status))?.id||'';
    list(); await preview();
  } catch(error) { if(owner===identity) el('feedback').textContent=message(error); }
  finally { refreshing=false; }
}
function retryId(op,prompt,count,settings) {
  const stored=JSON.parse(sessionStorage.getItem('draw-retry')||'null');
  if(stored && stored.op===op && stored.prompt===prompt && stored.count===count&&stored.settings===settings) return stored.id;
  const id=String(9999999999999-Date.now()).padStart(13,'0')+'-'+crypto.randomUUID();
  sessionStorage.setItem('draw-retry', JSON.stringify({id,op,prompt,count,settings})); return id;
}
async function submit(manual) {
  if(changing)return;
  const writing=mode==='write'&&!manual;
  const prompt=el('prompt').value.trim(), count=writing?1:el('count').valueAsNumber;
  if(!prompt){if(el('nodes').open)el('nodes').close(); el('prompt').focus(); el('prompt').reportValidity(); return;}
  if(!Number.isSafeInteger(count)||count<1){
    if(el('nodes').open)el('nodes').close();
    el('count').setCustomValidity('请填写有效的正整数张数');el('count').reportValidity();return;
  }
  if(!owner){ if(el('nodes').open)el('nodes').close(); pairing(); return; }
  const feedback=el(manual?'manualmsg':'feedback'), op=manual?'manual':writing?'write':'submit';
  const [width,height]=writing?[1920,1088]:dimensions();
  if(!writing&&![width,height].every(n=>Number.isInteger(n)&&n>=256&&n<=4096&&n%16===0)){
    if(el('nodes').open)el('nodes').close();
    el('feedback').textContent='宽高须为 256 至 4096 之间的 16 的倍数。';el('compose').reportValidity();return;
  }
  const settings={width,height,prepared:prepared&&!writing&&!manual};
  const id=retryId(op,prompt,count,JSON.stringify(settings));
  changing=true; el('draw').disabled=true; el('manual').disabled=true; feedback.textContent='正在连接云端…';
  try {
    const {job,input}=await api(op,{}, {id,prompt,count,...settings});
    sessionStorage.removeItem('draw-retry'); jobs.set(job.id,job); selected=job.id; index=0;
    list(); await preview();
    if(manual&&input) showInput(input);
    else feedback.textContent=job.note || state(job);
  } catch(error) { feedback.textContent=message(error); }
  finally {changing=false; el('draw').disabled=false; el('manual').disabled=false;}
}
function showInput(url) {
  const job=jobs.get(selected);
  el('manualmsg').textContent=(job?.series?'当前为第 '+(Math.floor(job.images.length/4)+1)+' 批。每批回传后，重新打开云端接线领取下一批地址。':'')+'将地址粘贴到接收节点 #510 的 url。';
  el('manualurl').hidden=false; el('manualurl').value=url; el('manualurl').select();
}
el('connect').onclick=pairing;
el('keyform').onsubmit=async event=>{
  event.preventDefault(); const code=el('key').value.trim(), previous=owner;
  if(!keyFormat.test(code)){el('pairmsg').textContent='请检查连接码是否复制完整。'; return;}
  owner=code;
  try { await api('gallery'); clearPrivate(); localStorage.setItem(storageKey,code); el('pair').close(); list(); await refresh(); }
  catch(error){owner=previous;el('pairmsg').textContent=message(error);}
};
el('logout').onclick=()=>{owner='';localStorage.removeItem(storageKey);sessionStorage.removeItem('draw-retry');clearPrivate();el('pair').close();list();preview();};
el('compose').onsubmit=event=>{event.preventDefault();submit(false);};
el('manual').onclick=()=>submit(true);
el('wiring').onclick=async()=>{
  el('manualmsg').textContent=''; el('manualurl').hidden=true; el('nodes').showModal();
  if(jobs.get(selected)?.status==='waiting'){
    try {const {input,job}=await api('wiring',{id:selected});if(job)jobs.set(job.id,job);if(input)showInput(input);else el('manualmsg').textContent='此任务已结束。';} catch(error){el('manualmsg').textContent=message(error);}
  }
};
el('refresh').onclick=()=>owner?refresh():pairing();
el('more').onclick=()=>refresh(true);
el('prev').onclick=()=>{index--;preview();};el('next').onclick=()=>{index++;preview();};
function viewerImage(){
  const total=jobs.get(selected)?.images.length||1;
  el('full').src=el('picture').src;el('viewPrev').hidden=el('viewNext').hidden=total<2;
  el('viewPrev').disabled=index<=0;el('viewNext').disabled=index>=total-1;
  el('viewPosition').textContent=total>1?(index+1)+' / '+total:'';
}
el('large').onclick=()=>{el('saveNote').textContent='';viewerImage();el('viewer').showModal();};
el('picture').onclick=()=>el('large').click();
async function turnImage(step){
  const total=jobs.get(selected)?.images.length||0;
  if(index+step<0||index+step>=total)return;
  index+=step;await preview();if(el('viewer').open&&!el('picture').hidden)viewerImage();
}
el('viewPrev').onclick=()=>turnImage(-1);el('viewNext').onclick=()=>turnImage(1);
el('viewer').onkeydown=e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();turnImage(e.key==='ArrowLeft'?-1:1);}};
for(const surface of [el('mat'),el('full')]){
  let touch=null;surface.addEventListener('touchstart',e=>{touch=e.touches.length===1?e.touches[0]:null;},{passive:true});
  surface.addEventListener('touchend',e=>{if(!touch)return;const dx=e.changedTouches[0].clientX-touch.clientX,dy=e.changedTouches[0].clientY-touch.clientY;touch=null;if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.3)turnImage(dx<0?1:-1);},{passive:true});
}
el('downloadImg').onclick=async()=>{
  const src=el('full').src, name=(selected?'画室-'+(index+1):'窗边的薄荷')+'.png';
  try{
    const response=await fetch(src,{credentials:'omit'});if(!response.ok)throw Error();
    const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');
    link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    el('saveNote').textContent='已准备原图下载。';
  }catch{const link=document.createElement('a');link.href=src;link.target='_blank';link.rel='noopener noreferrer';link.textContent='打开原图保存';el('saveNote').replaceChildren(link);}
};
const ideas={mint:sample.prompt,coast:'海边小屋的窗台上放着一封信，浅蓝的海面，夏日午后，水彩插画。',rain:'雨后的花市，摊主整理白色洋桔梗，屋檐滴水，柔和的街景插画。'};
document.querySelectorAll('[data-idea]').forEach(button=>button.onclick=()=>{prepared=false;el('prompt').value=ideas[button.dataset.idea];el('prompt').focus();});
el('prompt').onkeydown=event=>{if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();el('compose').requestSubmit();}};
function updateCount(){
  const value=el('count').valueAsNumber, valid=Number.isSafeInteger(value)&&value>0;
  el('count').setCustomValidity(valid?'':'请填写有效的正整数张数');
  el('minus').disabled=!valid||value<=1;
  el('batchHint').textContent=valid&&value>4?'分 '+Math.ceil(value/4)+' 批依次绘制，成图会逐批显示。':'';
}
el('count').oninput=updateCount;
el('minus').onclick=()=>{el('count').stepDown();updateCount();};
el('plus').onclick=()=>{el('count').stepUp();updateCount();};
el('stopSeries').onclick=async()=>{
  const id=selected; el('stopSeries').disabled=true;
  try{const {job}=await api('stop',{}, {id});jobs.set(id,job);list();await preview();}
  catch(error){el('feedback').textContent=message(error);}
  finally{el('stopSeries').disabled=false;}
};
updateCount();
const sizes={'16:9':[16,9,[64,96,128]],'4:3':[4,3,[224,336,448]],'3:2':[3,2,[320,480,640]],'1:1':[1,1,[768,1152,1536]]};
function dimensions(){
  const ratio=el('ratio').value;
  if(ratio==='custom')return [el('customWidth').valueAsNumber,el('customHeight').valueAsNumber];
  const [a,b]=ratio.split(':').map(Number), entry=sizes[a>=b?ratio:b+':'+a],scale=entry[2][Number(el('size').value)];
  return [a*scale,b*scale];
}
function showSize(){
  const custom=el('ratio').value==='custom';
  el('customSize').hidden=!custom;el('sizeLabel').hidden=custom;
  el('customWidth').disabled=el('customHeight').disabled=!custom||mode==='write';
  el('sizeInfo').textContent=mode==='write'?'提示词扩写':dimensions().map(n=>Number.isFinite(n)?n:'—').join(' × ')+' px';
}
function setMode(next,reset=true){
  mode=next; const writing=mode==='write';
  el('drawMode').setAttribute('aria-pressed',String(!writing));el('writeMode').setAttribute('aria-pressed',String(writing));
  el('sizeControls').hidden=writing;el('count').disabled=writing;el('wiring').hidden=writing;
  el('drawLabel').textContent=writing?'生成提示词':'生成插画';showSize();
  if(reset){selected='';index=0;prepared=false;el('feedback').textContent='';list();preview();}
}
el('drawMode').onclick=()=>setMode('draw');el('writeMode').onclick=()=>setMode('write');
for(const id of ['ratio','size','customWidth','customHeight'])el(id).oninput=showSize;
el('draftText').oninput=()=>{el('copyDraft').disabled=el('useDraft').disabled=!el('draftText').value.trim();};
el('copyDraft').onclick=async()=>{try{await navigator.clipboard.writeText(el('draftText').value);el('draftNote').textContent='提示词已复制。';}catch{el('draftText').select();el('draftNote').textContent='已选中文本，可手动复制。';}};
el('useDraft').onclick=()=>{const text=el('draftText').value.trim();if(!text)return;setMode('draw');el('prompt').value=text;prepared=true;el('feedback').textContent='将按这份定稿出图，可继续编辑。';el('prompt').focus();};
showSize();
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.closest('dialog').close());
async function poll(){
  if(!document.hidden&&!el('nodes').open&&!el('pair').open)await refresh();
  setTimeout(poll,[...jobs.values()].some(j=>pendingStates.has(j.status))?12000:60000);
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
list();preview();poll();
