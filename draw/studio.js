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
const labels = {submitting:'正在提交', running:'云端绘图中', waiting:'等待节点回传', review:'待核对', done:'已存云端', failed:'任务失败'};
const jobs = new Map();
let owner = localStorage.getItem(storageKey) || '';
let selected = '', index = 0, next = null, refreshing = false, changing = false, imageVersion = 0;
let currentImage = '', currentImageAt = 0;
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
function state(job) { return job.synced ? '已存 D 盘' : labels[job.status] || job.status; }
function date(t) { return new Date(t).toLocaleString('zh-CN', {month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}); }
function clearPrivate() {
  jobs.clear(); selected=''; index=0; next=null; currentImage=''; imageVersion++;
  el('full').removeAttribute('src'); el('manualurl').value=''; el('manualurl').hidden=true;
  el('manualmsg').textContent=''; el('feedback').textContent='';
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
    name.textContent=job.prompt; meta.textContent=date(job.created)+' · '+job.count+' 张';
    tag.className='status '+job.status; tag.textContent=state(job);
    row.onclick=() => { selected=job.id; index=0; list(); preview(); };
    info.append(name,meta); row.append(info,tag); host.append(row);
  }
  el('more').hidden=!next;
}
async function preview() {
  const version=++imageVersion, job=jobs.get(selected), hasImage=!!job?.images?.length;
  el('mat').classList.toggle('sample', !job); el('picbar').hidden=!hasImage;
  el('manualurl').hidden=true; el('manualurl').value='';
  if (!job) {
    currentImage=''; el('picture').src=sample.src; el('picture').hidden=false;
    el('picture').alt=sample.alt;
    el('picturestate').textContent='本站画廊示例'; el('caption').textContent=sample.title;
    el('details').textContent=sample.prompt; return;
  }
  el('caption').textContent=job.prompt; el('picturestate').textContent=state(job);
  const pic=job.images?.[index];
  el('details').textContent=pic ? pic.width+' × '+pic.height+' · PNG 原图 · '+state(job) : job.note||state(job);
  if (!pic) { currentImage=''; el('picture').hidden=true; el('picture').removeAttribute('src'); return; }
  const imageKey=job.id+'/'+index;
  el('position').textContent=(index+1)+' / '+job.images.length;
  el('prev').disabled=index===0; el('next').disabled=index===job.images.length-1;
  if (imageKey===currentImage && Date.now()-currentImageAt<25*60000) return;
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
    if(!selected) selected=page.jobs.find(job=>job.status==='running'||job.status==='submitting')?.id||'';
    list(); await preview();
  } catch(error) { if(owner===identity) el('feedback').textContent=message(error); }
  finally { refreshing=false; }
}
function retryId(op,prompt,count) {
  const stored=JSON.parse(sessionStorage.getItem('draw-retry')||'null');
  if(stored && stored.op===op && stored.prompt===prompt && stored.count===count) return stored.id;
  const id=String(9999999999999-Date.now()).padStart(13,'0')+'-'+crypto.randomUUID();
  sessionStorage.setItem('draw-retry', JSON.stringify({id,op,prompt,count})); return id;
}
async function submit(manual) {
  if(changing)return;
  if(!owner){ if(el('nodes').open)el('nodes').close(); pairing(); return; }
  const prompt=el('prompt').value.trim(), count=Number(new FormData(el('compose')).get('count'));
  if(!prompt){if(el('nodes').open)el('nodes').close(); el('prompt').focus(); el('prompt').reportValidity(); return;}
  const feedback=el(manual?'manualmsg':'feedback'), op=manual?'manual':'submit';
  const id=retryId(op,prompt,count);
  changing=true; el('draw').disabled=true; el('manual').disabled=true; feedback.textContent='正在连接云端…';
  try {
    const {job,input}=await api(op,{}, {id,prompt,count});
    sessionStorage.removeItem('draw-retry'); jobs.set(job.id,job); selected=job.id; index=0;
    list(); await preview();
    if(manual) showInput(input);
    else feedback.textContent=job.note || state(job);
  } catch(error) { feedback.textContent=message(error); }
  finally {changing=false; el('draw').disabled=false; el('manual').disabled=false;}
}
function showInput(url) {
  el('manualmsg').textContent='将此任务的专属地址粘贴到接收节点 #510 的 url。';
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
    try {const {input}=await api('wiring',{id:selected});showInput(input);} catch(error){el('manualmsg').textContent=message(error);}
  }
};
el('refresh').onclick=()=>owner?refresh():pairing();
el('more').onclick=()=>refresh(true);
el('prev').onclick=()=>{index--;preview();};el('next').onclick=()=>{index++;preview();};
el('large').onclick=()=>{el('full').src=el('picture').src;el('viewer').showModal();};
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.closest('dialog').close());
async function poll(){
  if(!document.hidden&&!el('nodes').open&&!el('pair').open)await refresh();
  setTimeout(poll,[...jobs.values()].some(j=>pendingStates.has(j.status))?12000:60000);
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
list();preview();poll();
