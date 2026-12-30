import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {serverGame,browserGame} from './game.js';

export async function testRecovery(page){
  const ui=page.locator('#lichess-review');
  const start=ui.locator('#start'),status=ui.locator('#status');
  const calls=()=>page.evaluate(()=>site.analysis.ceval.calls);
  async function begin(blocked){
    await page.reload();
    await start.waitFor();
    await page.evaluate(i=>{site.analysis.ceval.blocked=i},blocked);
    await start.click();
    await page.waitForFunction(i=>site.analysis.ceval.calls.includes(i),blocked);
  }
  async function complete(expected){
    await status.filter({hasText:'Разобрано: 4 из 4'}).waitFor();
    assert.equal(await ui.locator('#error').count(),0);
    assert.deepEqual(await calls(),expected);
  }

  // Two siblings share a ply but must never share a score or badge.
  await page.reload();
  await start.waitFor();
  const c0=new Chess();
  const alternatives=['e4','d4','c4'].map((san,i)=>{
    const m=c0.move(san);c0.undo();
    return {san,ply:1,uci:m.lan,fen:m.after,id:'b'+i};
  });
  await page.evaluate(alts=>{
    const a=site.analysis;
    const jump=a.jumpToMain.bind(a);
    a.jumpToMain=i=>{jump(i);a.nodeList=a.mainline.slice(0,i+1)};
    a.select=i=>{
      a.ceval.reset();
      a.nodeList=[a.mainline[0],alts[i]];
      a.path=alts[i].id;
    };
    a.mainline[0].eval={cp:20};
    a.mainline[1].eval={cp:-60,best:'e2e4'};
    alts[0].eval={cp:20};
    a.select(0);
  },alternatives);
  await ui.locator('#grade').filter({hasText:'1. e4 ·'}).waitFor();
  assert.deepEqual(await calls(),[]);
  await page.evaluate(()=>{
    site.analysis.ceval.blocked=1;
    site.analysis.select(1);
  });
  await page.waitForFunction(()=>site.analysis.ceval.calls.length===1);
  await page.evaluate(()=>{
    site.analysis.ceval.blocked=null;
    site.analysis.select(2);
  });
  await ui.locator('#grade').filter({hasText:'1. c4 ·'}).waitFor();
  await page.evaluate(()=>site.analysis.select(1));
  await ui.locator('#grade').filter({hasText:'1. d4 ·'}).waitFor();
  assert.deepEqual(await calls(),[1,1,1]);
  await ui.locator('#main').click();
  await ui.locator('#main').waitFor({state:'detached'});

  // The actual Lichess controller resets the worker on navigation, including
  // when the user has left the board switch off.
  for(const enabled of [false,true]){
    await begin(1);
    await page.evaluate(enabled=>{
      const a=site.analysis,e=a.ceval;
      a.cevalEnabled=(...args)=>{
        if(args.length)throw Error('Board switch changed');
        return enabled;
      };
      a.startCevalIfEnabled=()=>{e.lastStarted={path:a.path,restored:true}};
      a.jumpToMain(3);
      e.reset();
      if(enabled)a.startCevalIfEnabled();
      e.blocked=null;
    },enabled);
    await complete([0,1,1,2]);
    assert.deepEqual(await page.evaluate(()=>{
      const a=site.analysis;
      return [a.path,a.cevalEnabled(),!!a.ceval.lastStarted?.restored];
    }),['a1a2a3',enabled,enabled]);
  }

  // A cancelled search cannot supply a score to the next request.
  await begin(2);
  await ui.locator('#stop').click();
  assert.match(await status.innerText(),/Предварительно: 1 из 4/);
  assert.equal(await start.innerText(),'Продолжить');
  assert.equal(await page.evaluate(()=>site.analysis.ceval.resets),1);
  await page.evaluate(()=>{site.analysis.ceval.blocked=null});
  await start.click();
  await complete([0,1,2,2]);

  // Stopping before the first full row must still preserve the root score.
  await begin(1);
  await ui.locator('#stop').click();
  assert.equal(await status.count(),0);
  assert.equal(await start.innerText(),'Продолжить');
  await page.evaluate(()=>{site.analysis.ceval.blocked=null});
  await start.click();
  await complete([0,1,1,2]);

  // An engine failure also clears lastStarted, but it is not navigation.
  await begin(2);
  await page.evaluate(()=>{
    const e=site.analysis.ceval;
    e.reset();
    e.state=4;
  });
  await ui.getByText(/Движок Lichess недоступен/).waitFor();
  assert.deepEqual(await calls(),[0,1,2]);
  assert.equal(await start.innerText(),'Продолжить');
  await page.evaluate(()=>{
    const e=site.analysis.ceval;
    e.state=0;e.blocked=null;
  });
  await start.click();
  await complete([0,1,2,2]);

  // Other windows retain ownership. In particular release() must not clear
  // the flag with ceval.reset() or steal the engine back.
  await begin(2);
  await page.evaluate(()=>{site.analysis.ceval.wasUnloadedByAnotherWindow=true});
  await ui.getByText(/другой вкладке/).waitFor();
  assert.match(await status.innerText(),/Предварительно: 1 из 4/);
  assert.equal(await page.evaluate(()=>site.analysis.ceval.wasUnloadedByAnotherWindow),true);
  assert.equal(await page.evaluate(()=>site.analysis.ceval.resets),0);
  await page.evaluate(()=>{
    const e=site.analysis.ceval;
    e.reset();e.blocked=null;
  });
  await start.click();
  await complete([0,1,2,2]);

  await begin(2);
  await page.evaluate(()=>{
    const a=site.analysis;
    a.ceval.lastStarted={path:'other'};
    a.ceval.curEval={fen:a.mainline[2].fen,depth:20,cp:900};
  });
  await ui.getByText(/другой расчёт/).waitFor();
  assert.deepEqual(await page.evaluate(()=>{
    const e=site.analysis.ceval;
    return [e.resets,e.lastStarted.path,e.calls];
  }),[0,'other',[0,1,2]]);

  // Stale FENs are ignored. Short completed searches need not emit again.
  await page.reload();
  await start.waitFor();
  await page.evaluate(()=>{
    const a=site.analysis;
    a.mainline[0].ceval={fen:a.mainline[1].fen,cp:800,depth:19};
    a.mainline[1].ceval={cp:-60,depth:9,bestmove:'e7e5'};
    a.mainline[2].ceval={cp:-20,depth:8,millis:1000,pvs:[{moves:['g2g3']}]};
    a.ceval.isFinished=(_,n)=>n.ceval?.millis===1000;
  });
  await start.click();
  await complete([0]);

  await begin(1);
  await page.evaluate(()=>{
    const a=site.analysis;
    a.mainline[1].ceval={fen:a.mainline[1].fen,cp:-60,depth:16};
  });
  await complete([0,1,2]);

  // Idle without an emission: retry once. Repeating an idle search forever
  // would otherwise keep the review stuck at the same move.
  await begin(2);
  await page.evaluate(()=>{site.analysis.ceval.state=2});
  await ui.getByText(/Движок Lichess недоступен/).waitFor();
  assert.deepEqual(await calls(),[0,1,2,2]);
  assert.match(await status.innerText(),/Предварительно: 1 из 4/);

  // Don't activate an external engine or one prohibited by the board.
  for(const external of [false,true]){
    await page.reload();
    await start.waitFor();
    await page.evaluate(external=>{
      const a=site.analysis;
      if(external)a.ceval.engines={external:()=>true};
      else a.isCevalAllowed=()=>false;
    },external);
    await start.click();
    await ui.getByText(/Движок Lichess недоступен/).waitFor();
    assert.deepEqual(await calls(),[]);
  }

  // Changing the actual game cancels the request and its cache.
  await begin(2);
  await page.evaluate(()=>{site.analysis.mainline.pop();site.analysis.ceval.blocked=null});
  await ui.locator('header small').filter({hasText:'0/3'}).waitFor();
  await start.click();
  await status.filter({hasText:'Разобрано: 3 из 3'}).waitFor();
  assert.deepEqual(await calls(),[0,1,2,0,1,2]);

  // The same server data must yield the same comparison regardless of
  // board scores and handwritten annotations in the tree.
  const game=serverGame().map(({mark,assessment,...node})=>({...node,
    eval:assessment,glyphs:mark?[{id:mark,comp:true}]:[{id:4}],
    ceval:{cp:900,depth:18,pvs:[{moves:['a2a3']}]}}));
  await page.evaluate(nodes=>{site.analysis.mainline=nodes},game);
  await ui.locator('header small').filter({hasText:'0/87'}).waitFor();
  await start.click();
  await status.filter({hasText:'Разобрано: 87 из 87 · Сервер Lichess'}).waitFor();
  assert.deepEqual(await calls(),[0,1,2,0,1,2]);
  const stats=(await ui.locator('.stats').innerText()).replace(/\s+/g,' ');
  assert.match(stats,/76\.0 69\.4 Всего \?\? \+ × 4 5 Зевки Lichess 4 5/);
  await page.evaluate(()=>site.analysis.jumpToMain(32));
  await ui.getByText(/Nd4 · Зевок/).waitFor();
  await page.evaluate(()=>site.analysis.jumpToMain(33));
  await ui.getByText(/Qd1 · Упущенная возможность/).waitFor();
  await ui.getByText(/Пометка Lichess: Зевок/).waitFor();
  await page.evaluate(()=>site.analysis.jumpToMain(85));
  await ui.getByText(/Rh8#.*за 5 ходов/).waitFor();

  // The board may finish first. A later Lichess computer review is merged
  // into the same tree, without changing its path or reloading the page.
  const local=browserGame().map(({assessment,mark,...n})=>({...n,
    eval:{...assessment,pvs:assessment.lines?.map(p=>({moves:p.moves.join(' ')}))},
    glyphs:mark?[{id:mark,comp:true}]:[]}));
  await page.evaluate(nodes=>{
    const a=site.analysis;
    a.mainline=nodes.map(({eval:score,glyphs,...n})=>({...n,ceval:{cp:0,depth:15}}));
    a.jumpToMain(19);
  },local);
  await ui.locator('header small').filter({hasText:'0/70'}).waitFor();
  await start.click();
  await status.filter({hasText:'70 из 70 · Доска Lichess'}).waitFor();
  await ui.locator('#summary').click();
  await ui.getByText(/Re1 · Лучший/).waitFor();
  const before=await calls();
  await page.evaluate(nodes=>{
    site.analysis.idbTree={hasLocalAnalysis:true};
    site.analysis.mainline=nodes;
  },local);
  await ui.getByText(/Re1 · Зевок/).waitFor();
  await ui.getByText(/Nd5.*ферзя на e7/).waitFor();
  await page.evaluate(()=>site.analysis.jumpToMain(47));
  await ui.getByText(/Nd5 · Хороший/).waitFor();
  assert.match(await ui.locator('#note').innerText(),/cxd5\.\s+Лучше: Ne2/);
  await page.evaluate(()=>site.analysis.jumpToMain(49));
  await ui.getByText(/Qxg4 · Хороший/).waitFor();
  assert.match(await ui.locator('#note').innerText(),/Bxg4\.\s+Лучше: Nxf4/);
  await page.evaluate(()=>site.analysis.jumpToMain(67));
  await ui.getByText(/Rh1 · Ошибка/).waitFor();
  await ui.locator('#summary').click();
  assert.match(await status.innerText(),/70 из 70 · Компьютерный разбор Lichess/);
  assert.match((await ui.locator('.stats').innerText()).replace(/\s+/g,' '),/58\.8 69\.6 Всего \?\? \+ × 5 3 Зевки Lichess 5 3/);
  assert.deepEqual(await calls(),before);

  // On the actual ending the last two plies work even if ceval is gone.
  await page.reload();
  await start.waitFor();
  for(const i of [84,86,87]){
    delete game[i].eval;
    delete game[i].ceval;
  }
  await page.evaluate(nodes=>{
    const a=site.analysis;
    a.mainline=nodes;
    a.ceval.start=()=>{throw Error('No engine available')};
  },game);
  await ui.locator('header small').filter({hasText:'0/87'}).waitFor();
  await start.click();
  await status.filter({hasText:'Разобрано: 87 из 87'}).waitFor();
  await page.evaluate(()=>site.analysis.jumpToMain(87));
  await ui.getByText(/Rh8# ставит мат/).waitFor();

  // Change only the last two moves, so position 86 really needs a score.
  // Position 85 comes from the board and must survive the interruption.
  const c=new Chess(game[85].fen);
  for(const [i,san] of [[86,'Kh7'],[87,'Rb8']]){
    const m=c.move(san);
    game[i]={ply:i,uci:m.lan,fen:m.after,san,id:game[i].id};
  }
  delete game[85].eval;
  delete game[85].ceval;
  await page.evaluate(nodes=>{
    const a=site.analysis,e=a.ceval;
    a.mainline=nodes;
    e.blocked=86;
    e.start=function(path,steps){
      const {ply,fen}=steps.at(-1);
      this.calls.push(ply);
      if(ply===this.blocked)return false;
      this.lastStarted={path,steps};
      this.curEval={fen,depth:12,mate:ply===87?4:5};
      return true;
    };
  },game);
  await ui.locator('header small').filter({hasText:'0/87'}).waitFor();
  await start.click();
  await status.filter({hasText:'Предварительно: 85 из 87'}).waitFor();
  assert.equal(await start.innerText(),'Продолжить');
  assert.deepEqual(await calls(),[85,86]);
  await page.evaluate(()=>{site.analysis.ceval.blocked=null});
  await start.click();
  await status.filter({hasText:'Разобрано: 87 из 87'}).waitFor();
  assert.deepEqual(await calls(),[85,86,86,87]);
  assert.equal(await ui.locator('#error').count(),0);
  console.log('Navigation, resume, ownership, cached and server scores OK');
}
