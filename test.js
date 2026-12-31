import {chromium} from 'playwright-core';
import {Chess} from 'chess.js';
import assert from 'node:assert/strict';
import {testRecovery} from './test/recovery.js';
const publish=process.argv.includes('--public');
const dir=process.cwd()+(publish?'/dist/extension':'/extension');
const c=await chromium.launchPersistentContext('',{executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,
  args:[`--disable-extensions-except=${dir}`,`--load-extension=${dir}`]});
try{
  const p=await c.newPage();
  const errors=[];
  p.on('pageerror',e=>{errors.push(e.message);console.error(e)});
  p.on('console',msg=>console.log(msg.text().slice(0,200)));
  const game=new Chess();
  const nodes=[{ply:0,fen:game.fen()}];
  for(const san of ['f3','e5','g4','Qh4#']){
    const m=game.move(san);
    nodes.push({ply:nodes.length,fen:m.after,san,uci:m.lan,id:'a'+nodes.length});
  }
  await p.route('https://lichess.org/**',r=>r.fulfill({contentType:'text/html',body:`
    <div class="analyse__board"><div class="cg-wrap"></div></div>
    <div class="analyse__tools"><div class="analyse__moves"><move p="a1">f3</move></div></div>
    <script>window.site={analysis:{ongoing:false,data:{game:{variant:{key:'standard'}}},
      mainline:${JSON.stringify(nodes)},path:'',bottomColor:()=>'white',redraw(){},
      ceval:{calls:[],resets:0,start(path,steps){
        const n=steps.at(-1),i=n.ply;
        this.lastStarted={path,steps};
        this.calls.push(i);
        if(this.blocked===i)return true;
        this.curEval={fen:n.fen,depth:12,cp:[20,-60,-20,null][i],mate:i===3?-1:null,
          pvs:[{moves:[['e2e4','e7e5','g2g3','d8h4'][i]]}]};
        return true;
      },reset(){
        this.stopped=true;this.resets++;this.lastStarted=undefined;this.curEval=null;this.wasUnloadedByAnotherWindow=false;
      }},
      jumpToMain(i){this.path=this.mainline.slice(1,i+1).map(n=>n.id).join('')}}}</script>`}));
  await p.goto('https://lichess.org/analysis');
  p.setDefaultTimeout(12000);
  await p.locator('#start').click();
  await p.locator('.stats,#error').first().waitFor();
  assert.deepEqual(await p.evaluate(()=>site.analysis.ceval.calls),[0,1,2]);
  assert.ok(await p.evaluate(()=>site.analysis.ceval.stopped));
  console.log(await p.locator('article').innerText());
  assert.equal(await p.locator('.lr-icon').count(),1);
  const icons=p.locator('.stats img');
  assert.equal(await icons.count(),11);
  assert.equal(await p.getByText('Хитрый ход',{exact:true}).count(),0);
  await icons.evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
  if(publish)assert.ok(await icons.evaluateAll(images=>images.every(img=>img.src.startsWith('data:image/svg+xml;'))));
  await p.locator('#first').click();
  await p.locator('#note').waitFor();
  assert.equal(await p.locator('#local').count(),0);
  const note=await p.locator('#note').innerText();
  assert.ok(note.trim()&&note.split('\n').length<=2);
  assert.doesNotMatch(note,/Продолжение:|п\. п\.|Stockfish/);
  await p.locator('#next').click();
  await p.locator('#grade').filter({hasText:'e5'}).waitFor();
  await p.locator('#next').click();
  await p.locator('#grade').filter({hasText:'g4'}).waitFor();
  await p.getByText(/мат в один ход: Qh4#/).waitFor();
  await p.locator('#prev').click();
  await p.locator('#grade').filter({hasText:'e5'}).waitFor();
  await p.locator('#prev').click();
  await p.locator('#grade').filter({hasText:'f3'}).waitFor();
  assert.equal(await p.locator('#coach').count(),0);
  const sw=c.serviceWorkers()[0];
  const settings=await c.newPage();
  await settings.goto(new URL('/settings.html',sw.url()).href);
  await settings.locator('#icon-brilliant').waitFor();
  assert.equal(await settings.locator('#icon-tricky').count(),0);
  assert.equal(await settings.locator('input[type=password]').count(),0);
  const permissions=await sw.evaluate(()=>chrome.permissions.getAll());
  assert.ok(permissions.origins.every(origin=>origin==='https://lichess.org/*'));
  assert.equal(await settings.locator('#theme').inputValue(),'dark');
  await sw.evaluate(()=>chrome.storage.local.set({theme:'green'}));
  await settings.reload();
  await settings.locator('#icon-brilliant').waitFor();
  assert.equal(await settings.locator('#theme').inputValue(),'dark');
  await settings.locator('#theme').selectOption('custom');
  const customPanel=p.locator('#lichess-review[data-theme=custom]');
  await customPanel.waitFor();
  await settings.locator('#background-hex').fill('#F5ECD9');
  await settings.locator('#background-hex').press('Enter');
  await settings.locator('#accent-hex').fill('124896');
  await settings.locator('#accent-hex').press('Enter');
  await p.waitForFunction(()=>document.querySelector('#lichess-review')?.style.getPropertyValue('--custom-accent')==='#124896');
  assert.equal(await customPanel.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(245, 236, 217)');
  assert.equal(await customPanel.evaluate(el=>getComputedStyle(el).color),'rgb(0, 0, 0)');
  await settings.locator('#accent-hex').fill('bogus');
  await settings.locator('#accent-hex').press('Enter');
  assert.equal(await settings.locator('#accent-hex').inputValue(),'#124896');
  const firstIcon=await p.locator('.lr-icon').getAttribute('title');
  const file=await settings.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
  const png=name=>({name,mimeType:'image/png',buffer:Buffer.from(file,'base64')});
  await settings.locator('#pack').setInputFiles([png('brilliant.png'),png('BEST.PNG'),png('tricky.png')]);
  await settings.getByText(/Значков загружено: 2.*tricky/).waitFor();
  await settings.locator('#pack').setInputFiles([png('book.png'),{...png('miss.png'),buffer:Buffer.from('bad')}]);
  await settings.getByText(/Не удалось открыть miss/).waitFor();
  assert.equal(await settings.locator('#grid .custom').count(),2);
  const pick=settings.waitForEvent('filechooser');
  await settings.getByTitle('Заменить: '+firstIcon,{exact:true}).click();
  await (await pick).setFiles(png('any.png'));
  await p.locator('.lr-icon[src^="data:image/png"]').waitFor();
  await p.locator('.cg-wrap img[src^="data:image/png"]').waitFor();
  await settings.reload();
  await settings.locator('#icon-brilliant.custom').waitFor();
  assert.equal(await settings.locator('#theme').inputValue(),'custom');
  assert.equal(await settings.locator('#background-color').inputValue(),'#f5ecd9');
  assert.equal(await settings.locator('#accent-color').inputValue(),'#124896');
  settings.once('dialog',d=>d.accept());
  await settings.locator('#reset').click();
  await p.locator('.lr-icon[src^="data:image/svg"]').waitFor();
  await settings.locator('#theme').selectOption('dark');
  await p.locator('#lichess-review[data-theme=dark]').waitFor();
  await p.evaluate(()=>site.analysis.jumpToMain(2));
  await p.getByText(/e5 ·/).waitFor();
  assert.ok((await p.locator('#note').innerText()).trim());
  await p.evaluate(()=>site.analysis.jumpToMain(3));
  await p.getByText(/g4 · Зевок/).waitFor();
  await p.locator('.cg-wrap img').waitFor();
  await p.evaluate(()=>new Promise(resolve=>{
    const a=site.analysis;
    window.addEventListener('lr-state',()=>resolve(),{once:true});
    for(const [i,n] of a.mainline.entries())n.eval={cp:[20,-60,-20,-550,-10000][i]};
    a.mainline[3].glyphs=[{id:2,comp:true}];
    a.mainline[3].eval.best='e2e4';
    a.mainline[1].eval.cp=-61;
  }));
  await p.locator('#start').click();
  await p.getByText('Разобрано: 4 из 4 · Сервер Lichess').waitFor();
  assert.deepEqual(await p.evaluate(()=>site.analysis.ceval.calls),[0,1,2]);
  await p.locator('#summary').click();
  await p.getByText(/g4 · Зевок/).waitFor();
  await p.getByText(/Пометка Lichess: Ошибка/).waitFor();
  await p.getByText(/Лучше: e4/).waitFor();
  await p.getByText(/мат в один ход: Qh4#/).waitFor();
  await p.reload();
  await p.locator('#start').waitFor();
  await p.evaluate(()=>{site.analysis.ceval.start=()=>false});
  await p.locator('#start').click();
  await p.getByText(/Движок Lichess недоступен/).waitFor();
  assert.equal(await p.locator('.stats').count(),0);
  await p.evaluate(()=>{site.analysis.ceval.start=()=>true});
  await p.locator('#start').click();
  await p.locator('#stop').click();
  await p.locator('#start').waitFor();
  assert.ok(await p.evaluate(()=>site.analysis.ceval.stopped));
  await p.evaluate(()=>site.analysis.ongoing=true);
  await p.locator('#lichess-review').waitFor({state:'detached'});
  await testRecovery(p);
  assert.deepEqual(errors,[]);
  console.log('OK');
}finally{await c.close()}
