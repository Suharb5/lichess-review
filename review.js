import {analyze,labels,explainLocal,gameAccuracy} from './core.js';
import {applyTheme} from './extension/appearance.js';
import css from './review.css';
let customIcons={};
const icon=name=>customIcons[name]||BADGES[name];
const host=document.createElement('section'),root=host.attachShadow({mode:'open'});
host.id='lichess-review';
const style=document.createElement('style');
style.textContent=css;
const panel=document.createElement('div');
root.append(style,panel);
const badge=document.createElement('img');
badge.style.cssText='position:absolute;width:5.4%;height:5.4%;pointer-events:none;z-index:10;filter:drop-shadow(0 1px 2px #0005)';
let state,signature,paths,rows=[],running=false,summary=false,collapsed=false,error='',generation=0;
const selected=()=>paths?.get(state?.path)??-1;
const variations=new Map(),variationScores=new Map();
let activeVariation,variationError='';
const rowAt=path=>variations.get(path)??rows[paths?.get(path)-1];
const partial=()=>rows.length>0&&rows.length<state.nodes.length-1;
async function request(msg){
  const result=await chrome.runtime.sendMessage(msg);
  if(!result||result.error)throw Error(result?.error||'Обновите страницу');
  return result;
}
function jump(i){
  summary=false;
  window.dispatchEvent(new CustomEvent('lr-jump',{detail:state.nodes[i].ply}));
  render();
}
function decorate(){
  const wrap=document.querySelector('.analyse__board .cg-wrap');
  const row=rowAt(state?.path);
  if(row && wrap && !collapsed){
    let x=row.to.charCodeAt(0)-97,y=8-Number(row.to[1]);
    if(state.black){x=7-x;y=7-y}
    badge.style.left=Math.min(94.6,x*12.5+9.4)+'%';
    badge.style.top=Math.max(0,y*12.5-2)+'%';
    if(badge.src!==icon(row.kind))badge.src=icon(row.kind);
    badge.alt=labels[row.kind];
    if(badge.parentNode!==wrap)wrap.append(badge);
  }else badge.remove();
  for(const el of document.querySelectorAll('.analyse__moves move[p]')){
    const r=rowAt(el.getAttribute('p'));
    const old=el.querySelector('.lr-icon');
    if(!r||collapsed){old?.remove();continue}
    if(old?.title===labels[r.kind]&&old.src===icon(r.kind))continue;
    old?.remove();
    const img=new Image();
    img.src=icon(r.kind); img.title=labels[r.kind]; img.className='lr-icon';
    img.style.cssText='width:1.15em;height:1.15em;vertical-align:middle;margin-left:3px;pointer-events:none';
    el.append(img);
  }
}
function stats(){
  const sides=['w','b'].map(c=>rows.filter(r=>r.color===c));
  const accuracy=gameAccuracy(rows);
  const sources=new Set(rows.flatMap(r=>r.sources));
  const source=sources.has('server')?(state.localReview?'Компьютерный разбор Lichess':
    sources.has('board')?'Сервер и доска Lichess':'Сервер Lichess'):
    sources.has('board')?'Доска Lichess':'Правила шахмат';
  const counts=filter=>sides.map(s=>`<span>${s.filter(filter).length}</span>`).join('');
  const serverMarks=rows.some(r=>r.markSource==='server');
  return `<small id="status">${partial()?'Предварительно':'Разобрано'}: ${rows.length} из ${state.nodes.length-1} · ${source}</small>
    <div class="stats"><b>Точность, %</b><span>Белые</span><span>Чёрные</span><span></span>
    <span class="score white">${accuracy.w?.toFixed(1)??'—'}</span><span class="score">${accuracy.b?.toFixed(1)??'—'}</span>
    <div class="row" title="Зевки и упущенные возможности">Всего ?? + ×</div>${counts(r=>r.kind==='blunder'||r.kind==='miss')}
    ${serverMarks?`<div class="row" title="Зевки по компьютерным пометкам Lichess">Зевки Lichess</div>${counts(r=>r.markSource==='server'&&r.mark==='blunder')}`:''}
    ${Object.keys(labels).map(k=>`<div class="row"><img src="${icon(k)}">${labels[k]}</div>
    ${counts(r=>r.kind===k)}`).join('')}</div>`;
}
let pending,sequence=0;
const scoreCache=new Map();
function release(){
  pending?.finish(null,'Остановлено');
  window.dispatchEvent(new Event('lr-release'));
}
window.addEventListener('lr-score',e=>{
  const {id,assessment,error}=JSON.parse(e.detail);
  if(pending?.id===id)pending.finish(assessment,error);
});
function boardEval(fen,index,variation){
  return new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>finish(null,'Нет ответа от Lichess. Обновите страницу.'),35000);
    function finish(assessment,error){
      clearTimeout(timer);
      pending=null;
      if(error)return reject(Error(error));
      if(!variation)scoreCache.set(index,assessment);
      resolve(assessment);
    }
    pending={id,finish};
    window.dispatchEvent(new CustomEvent('lr-board',{detail:JSON.stringify({id,fen,index,variation})}));
  });
}
function cancelVariation(){
  if(activeVariation){
    activeVariation=null;
    release();
  }
  variationError='';
}
// Share the single board worker. During a full review, a selected variation
// gets the next free slot, then mainline analysis continues where it left off.
async function reviewVariation(){
  const {path,variation}=state;
  if(!variation||activeVariation||variations.has(path)||variationError)return;
  const job=activeVariation={};
  let key='';
  const keys=variation.map((n,i)=>i?key+=n.id:'');
  const nodes=variation.map((node,i)=>{
    const cached=scoreCache.get(paths.get(keys[i]))??variationScores.get(keys[i]);
    return {...node,assessment:node.assessment?.source==='server'?node.assessment:cached??node.assessment};
  });
  const from=nodes.length-1;
  try{
    const [row]=await analyze(nodes,async (_,index)=>{
      if(activeVariation!==job)throw Error('Переход к другому ходу');
      const score=await boardEval(nodes[index].fen,index,path);
      if(activeVariation===job)variationScores.set(keys[index],score);
      return score;
    },()=>{},{from,previous:rowAt(keys[from-1])});
    if(activeVariation===job)variations.set(path,row);
  }catch(e){
    if(activeVariation===job)variationError=e.message;
  }finally{
    if(activeVariation===job){
      activeVariation=null;
      if(!running)release();
      render();
    }
  }
}
function render(){
  if(!state)return;
  const i=selected(), r=rowAt(state.path), total=state.nodes.length-1;
  const branch=state.variation&&!summary;
  const btn=(id,text,cls='',off=false)=>`<button id="${id}" class="${cls}" ${off?'disabled':''}>${text}</button>`;
  let body='';
  if(error||branch&&variationError)body='<p id="error"></p>';
  if(!rows.length && !running&&!branch){
    const count=state.nodes.filter((n,i)=>n.assessment||scoreCache.has(i)).length;
    body+=total?`<small>${count?`Lichess: ${count} поз. · пропуски досчитает движок доски`:'Включать движок Lichess вручную не нужно.'}</small><footer>${btn('start',scoreCache.size?'Продолжить':'Начать разбор','primary')}</footer>`:'Сделайте ход или импортируйте PGN.';
  }else if(rows.length||branch){
    if(branch)body+='<small>Боковой вариант</small>';
    if(summary)body+=stats();
    else if(r){
      body+=`<div class="bubble"><div class="row"><img src="${icon(r.kind)}"><b id="grade"></b></div><p id="note"></p></div>`;
    }else if(branch)body+=variationError?btn('retry','Повторить'):'<p>Оцениваю ход…</p>';
    else body+=i===0?'Начальная позиция.':
      running?'Lichess рассчитывает ход…':'Этот ход ещё не разобран.';
    const summaryButton=rows.length?btn('summary',summary?'К ходам':'Итоги'):'';
    if(branch)body+=`<footer>${summaryButton}${btn('main','К партии','primary')}${!rows.length&&!running?btn('start','Начать разбор'):''}</footer>`;
    else body+=`<footer>${summaryButton}${btn('first','К первому ходу','primary')}
      ${btn('prev','‹','',i<=1)}${btn('next','›','',i<0||i>=rows.length)}</footer>`;
  }
  panel.innerHTML=`<header><strong>Разбор партии</strong><small>${running?'⚡ ':''}${rows.length}/${total}</small>
    ${running?btn('stop','Стоп'):partial()?btn('start','Продолжить','resume'):rows.length?btn('start','↻','tiny'):''}${btn('options','⚙','tiny')}${btn('toggle',collapsed?'+':'−','tiny')}</header>
    ${running?`<progress value="${rows.length}" max="${total}"></progress>`:''}${collapsed?'':`<article>${body}</article>`}`;
  if(root.getElementById('error'))root.getElementById('error').textContent=variationError||error;
  if(root.getElementById('grade')){
    const p=r.position;
    root.getElementById('grade').textContent=`${Math.ceil(r.ply/2)}${r.color==='w'?'.':'…'} ${p.played} · ${labels[r.kind]}`;
    r.local??=explainLocal(p);
    const note=root.getElementById('note');
    note.style.whiteSpace='pre-line';
    note.textContent=[r.local,
      r.mark&&r.mark!==r.kind&&`Пометка Lichess: ${labels[r.mark]}`].filter(Boolean).join('\n');
  }
  decorate();
}
let refreshTimer,reviewChanged=false;
function scheduleRefresh(){
  clearTimeout(refreshTimer);
  if(!reviewChanged||running||!rows.length||partial())return;
  // Merge a burst of Lichess review updates in one pass. Never start the
  // worker again or discard a completed review if a score is unavailable.
  refreshTimer=setTimeout(async()=>{
    const id=generation;
    const nodes=state.nodes.map((node,i)=>({...node,assessment:
      node.assessment?.source==='server'?node.assessment:scoreCache.get(i)??node.assessment}));
    let updated;
    try{
      updated=await analyze(nodes,()=>{throw Error('Нет сохранённой оценки')},()=>{});
    }catch{return}
    if(id!==generation||updated.length!==rows.length)return;
    reviewChanged=false;
    updated.forEach((row,i)=>{
      if(JSON.stringify(row.position)===JSON.stringify(rows[i].position))
        updated[i]=Object.assign(rows[i],row);
    });
    rows=updated;
    nodes.forEach((n,i)=>{if(n.assessment?.source==='server')scoreCache.set(i,n.assessment)});
    render();
  },450);
}
async function start(){
  if(running)return;
  clearTimeout(refreshTimer);reviewChanged=false;
  cancelVariation();
  variations.clear();variationScores.clear();
  const id=++generation;
  if(rows.length&&!partial())scoreCache.clear();
  // Replay the completed prefix from memory. Newly available server
  // assessments take precedence, including after a manual interruption.
  const nodes=state.nodes.map((node,i)=>{
    if(node.assessment&&(node.assessment.source==='server'||scoreCache.get(i)?.source!=='server'))
      scoreCache.set(i,node.assessment);
    return {...node,assessment:scoreCache.get(i)};
  });
  rows=[];running=true;summary=false;error='';render();
  let painted=0;
  try{
    const result=await analyze(nodes,async (fen,index)=>{
      if(id!==generation)throw Error('Остановлено');
      if(state.variation)await reviewVariation();
      if(id!==generation)throw Error('Остановлено');
      const score=await boardEval(nodes[index].fen,index);
      if(id!==generation)throw Error('Остановлено');
      return score;
    },row=>{
      if(id!==generation)throw Error('Остановлено');
      rows.push(row);
      const current=selected()===rows.length;
      if(!current&&rows.length>1&&performance.now()-painted<60)return;
      painted=performance.now();
      if(rows.length===1||current||summary)render();
      else{
        root.querySelector('small').textContent=`⚡ ${rows.length}/${state.nodes.length-1}`;
        root.querySelector('progress').value=rows.length;
        const next=root.getElementById('next');
        if(next)next.disabled=selected()<0||selected()>=rows.length;
        decorate();
      }
    });
    if(id===generation)rows=result;
  }catch(e){if(id===generation)error=e.message}
  if(id===generation){
    release();running=false;summary=!state.variation;render();
    scheduleRefresh();
    if(state.variation)reviewVariation();
  }
}
panel.onclick=async e=>{
  if(!e.isTrusted)return;
  const i=selected(),r=rowAt(state.path);
  switch(e.target.id){
    case 'options':return request({type:'options'});
    case 'start':return start();
    case 'stop':
      generation++;cancelVariation();release();running=false;summary=!!rows.length;
      if(state.variation&&!r)variationError='Оценка варианта остановлена.';
      break;
    case 'main':return jump(Math.min(state.variation.length,state.nodes.length)-1);
    case 'retry':variationError='';if(!running)reviewVariation();break;
    case 'summary':summary=!summary;break;
    case 'first':return jump(1);
    case 'prev':return jump(i-1);
    case 'next':return jump(i+1);
    case 'toggle':collapsed=!collapsed;break;
    default:return;
  }
  render();
};
window.addEventListener('lr-state',e=>{
  const next=JSON.parse(e.detail);
  const key=next&&JSON.stringify(next.nodes.map(n=>[n.id,n.fen,n.uci]));
  const changed=key!==signature||next?.path!==state?.path||next?.black!==state?.black;
  const moved=key!==signature||next?.path!==state?.path;
  if(moved)cancelVariation();
  if(key!==signature){
    clearTimeout(refreshTimer);reviewChanged=false;
    release();scoreCache.clear();
    variations.clear();variationScores.clear();
    generation++;running=false;rows=[];summary=false;error='';signature=key;
    let path='';
    paths=new Map(next?.nodes.map((n,i)=>[i?path+=n.id:'',i]));
  }else if(next&&(rows.length||running)&&next.nodes.some((n,i)=>{
    const old=state.nodes[i];
    return n.markSource==='server'&&n.mark!==old.mark||
      n.assessment?.source==='server'&&JSON.stringify(n.assessment)!==JSON.stringify(old.assessment);
  })){
    reviewChanged=true;
    scheduleRefresh();
  }
  if(next?.path!==state?.path)summary=false;
  state=next;
  if(!state){host.remove();decorate();return}
  if(!host.isConnected)document.querySelector('.analyse__tools')?.prepend(host);
  if(changed||!running&&!rows.length)render();
  if(moved&&state.variation&&!running)reviewVariation();
});
async function loadAppearance(){
  const prefs=await request({type:'appearance'});
  applyTheme(host,prefs.theme,prefs.themeColors);
  customIcons=prefs.customIcons||{};
  render();
}
chrome.runtime.onMessage.addListener(msg=>{
  if(msg.type==='appearanceChanged')loadAppearance();
});
loadAppearance().catch(()=>{});
window.dispatchEvent(new Event('lr-sync'));
setInterval(()=>{
  if(!state)return;
  if(!host.isConnected)document.querySelector('.analyse__tools')?.prepend(host);
  if(rows.length||variations.size)decorate();
},900);
