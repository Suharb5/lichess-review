import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {moves,serverGame} from './test/game.js';
import {analyze,explainLocal,labels,gameAccuracy} from './core.js';
const dir=process.cwd()+'/extension';
async function openGame(p,pgn,enabled){
  const response=await p.goto('https://lichess.org/analysis/pgn/'+encodeURIComponent(pgn));
  assert.ok(response.ok(),`Lichess: HTTP ${response.status()}`);
  await p.locator('#lichess-review #start').waitFor();
  await p.waitForFunction(()=>window.site?.analysis?.asyncReady);
  await p.evaluate(enabled=>{
    const a=site.analysis;
    a.cevalEnabled(enabled);
    if(enabled)a.jumpToMain(3);
    a.redraw();
  },enabled);
}
async function shortGame(p){
  await openGame(p,'1.f3_e5_2.g4_(2.e4_Nf6)_Qh4#',false);
  await p.locator('#lichess-review #start').click();
  await p.locator('#lichess-review .stats,#lichess-review #error').first().waitFor({timeout:60000});
  console.log(await p.locator('#lichess-review article').innerText());
  assert.equal(await p.locator('#lichess-review #error').count(),0);
  assert.equal(await p.evaluate(()=>site.analysis.cevalEnabled()),false);
  assert.equal(await p.evaluate(()=>!!site.analysis.ceval.lastStarted),false);
  await p.locator('.analyse__moves move').filter({hasText:'g4'}).first().click();
  await p.locator('#grade').filter({hasText:'Зевок'}).waitFor();
  await p.locator('.analyse__board .cg-wrap img[alt="Зевок"]').waitFor();
  assert.equal(await p.locator('.lr-icon').count(),4);
  await p.locator('#lichess-review #next').click();
  await p.locator('#grade').filter({hasText:'Qh4#'}).waitFor();
  const ui=p.locator('#lichess-review');
  await p.evaluate(()=>{
    window.branchCalls=[];
    window.addEventListener('lr-board',e=>branchCalls.push(JSON.parse(e.detail).index));
  });
  const move=san=>p.locator('.analyse__moves move[p]').filter({hasText:san});
  await move('e4').click();
  await ui.locator('#grade').filter({hasText:'2. e4 ·'}).waitFor();
  assert.ok(await ui.locator('#note').innerText());
  await move('e4').locator('.lr-icon').waitFor();
  await move('Nf6').click();
  await ui.locator('#grade').filter({hasText:'2… Nf6 ·'}).waitFor();
  await move('Nf6').locator('.lr-icon').waitFor();
  assert.equal(await p.locator('.lr-icon').count(),6);
  assert.equal(await p.evaluate(()=>site.analysis.cevalEnabled()),false);
  assert.deepEqual(await p.evaluate(()=>branchCalls),[3,4]);
  await move('e4').click();
  await ui.locator('#grade').filter({hasText:'2. e4 ·'}).waitFor();
  assert.deepEqual(await p.evaluate(()=>branchCalls),[3,4]);
  await ui.locator('#main').click();
  await ui.locator('#grade').filter({hasText:'g4 · Зевок'}).waitFor();
  await ui.locator('#summary').click();
  assert.match(await ui.locator('#status').innerText(),/4 из 4/);
  console.log('Live variation e4 Nf6 and mainline OK');
}

async function fullGame(p,enabled){
  await openGame(p,moves.join('_'),enabled);
  const ui=p.locator('#lichess-review');
  assert.deepEqual(await p.evaluate(()=>site.analysis.mainline.slice(1).map(n=>n.san)),moves);
  // Navigate during real ceval work. No engine methods or scores are mocked.
  await p.evaluate(()=>{
    const a=site.analysis;
    window.requests=[];
    window.jumps=[];
    window.addEventListener('lr-board',e=>{
      const {index}=JSON.parse(e.detail);
      requests.push(index);
      if(index===11||index===65)setTimeout(()=>{
        a.jumpToMain(index-3);
        a.redraw();
        jumps.push(a.path);
      },10);
    });
  });
  await ui.locator('#start').click();
  await p.waitForFunction(()=>requests.at(-1)>=20,null,{timeout:60000});
  await ui.locator('#stop').click();
  const partial=await ui.locator('#status').innerText();
  const finished=Number(partial.match(/^Предварительно: (\d+) из 87/)?.[1]);
  assert.ok(finished>=19&&finished<65,partial);
  assert.equal(await p.evaluate(()=>site.analysis.cevalEnabled()),enabled);
  const previous=await p.evaluate(()=>requests.length);
  await ui.getByRole('button',{name:'Продолжить'}).click();
  await ui.locator('#stop').waitFor({state:'detached',timeout:240000});
  if(await ui.locator('#error').count())assert.fail(await ui.locator('#error').innerText());
  await ui.locator('#status').filter({hasText:'Разобрано: 87 из 87'}).waitFor();
  const state=await p.evaluate(()=>{
    const a=site.analysis;
    return {path:a.path,enabled:a.cevalEnabled(),working:a.ceval.lastStarted?.path,jumps,requests};
  });
  assert.equal(state.enabled,enabled);
  assert.equal(state.jumps.length,2);
  assert.equal(state.path,state.jumps.at(-1));
  assert.equal(state.working,enabled?state.path:undefined);
  assert.ok(state.requests.slice(previous).every(i=>i>finished),'Completed work repeated');
  assert.ok(state.requests.every(i=>![84,86,87].includes(i)),'Unexpected search for a known mate');
  const grades=await p.locator('.analyse__moves move[p] .lr-icon').evaluateAll(imgs=>
    imgs.map(img=>[img.parentNode.getAttribute('p').length/2,img.title]).sort((a,b)=>a[0]-b[0]));
  assert.deepEqual(grades.map(([i])=>i),moves.map((_,i)=>i+1));
  assert.equal(grades.at(-1)[1],labels.best);
  console.log(`Board switch ${enabled?'on':'off'}, resumed after ${finished}, ${state.requests.length} requests`);
  console.log(await ui.locator('article').innerText());
  return grades.map(g=>g[1]);
}

async function run(test,enabled){
  const c=await chromium.launchPersistentContext('',{executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:false,
    viewport:{width:930,height:850},args:[`--disable-extensions-except=${dir}`,`--load-extension=${dir}`]});
  try{
    const p=c.pages()[0];
    p.setDefaultTimeout(15000);
    p.on('pageerror',e=>console.log(e.message));
    return await test(p,enabled);
  }finally{await c.close()}
}
async function compare(off,on){
  const rows=await analyze(serverGame(),()=>assert.fail('Missing server score'),()=>{});
  const table=[['Ход','Пометка Lichess','Разбор по серверу','Доска, выкл.','Доска, вкл.',
    'Потеря по серверу, п. п.','Лучший ход по серверу','Пояснение по серверу']];
  for(const [i,r] of rows.entries()){
    const name=`${Math.ceil(r.ply/2)}${r.color==='w'?'.':'…'}${r.position.played}`;
    table.push([name,labels[r.mark]??'—',labels[r.kind],off[i],on[i],r.loss.toFixed(1),
      r.position.bestLine.split(' ')[0],explainLocal(r.position).replaceAll('\n',' ')]);
  }
  console.log('Server replay:',gameAccuracy(rows));
  writeFileSync('comparison-87.tsv',table.map(fields=>fields.join('\t')).join('\n')+'\n');
}
if(process.argv.includes('--full')){
  const off=await run(fullGame,false);
  const on=await run(fullGame,true);
  if(process.argv.includes('--report'))await compare(off,on);
}else await run(shortGame);
console.log('Live test OK');
