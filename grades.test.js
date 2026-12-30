import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
import {analyze,analyzeVerified,gameAccuracy,baseGrade,explainLocal} from './core.js';
import {moves,serverGame,browserGame} from './test/game.js';

test('Deeper verification shares adjacent positions and leaves server scores alone',async()=>{
  const nodes=[{fen:new Chess().fen()},{uci:'a2a3'},{uci:'a7a6'},
    {uci:'b2b3',assessment:{source:'server',cp:0}}];
  const calls=[[],[]];
  const rows=await analyzeVerified(nodes,(fen,verify)=>{
    const index=calls[+verify].push(fen)-1;
    return [{cp:index===1?(verify?20:400):0,pv:[]}];
  },()=>{});
  assert.equal(calls[0].length,3);
  assert.deepEqual(calls[1],calls[0]);
  assert.equal(rows[0].position.after,-20);
  assert.equal(rows[1].position.before,20);
  assert.equal(rows[0].kind,'book');
  assert.ok(rows[0].loss<2);
});

test('Expected points thresholds, in percentage points',()=>{
  assert.deepEqual([0,0.01,1.99,2,4.99,5,9.99,10,19.99,20,100].map(baseGrade),
    ['best','excellent','excellent','good','good','inaccuracy','inaccuracy','mistake','mistake','blunder','blunder']);
});
async function sample(fen,uci,best,cp,rating){
  const scores=[[{cp:0,pv:[best]}],[{cp,pv:[]}]];
  return (await analyze([{fen},{uci,ply:1,rating}],()=>scores.shift(),()=>{}))[0];
}
test('Tricky requires a distinct fork and good or inaccurate loss',async()=>{
  const fen='r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1';
  const fork=await sample(fen,'d5c7','e1d1',40);
  assert.equal(fork.kind,'tricky');
  assert.equal(fork.motif,'вилка');
  assert.equal((await sample(fen,'d5c7','e1d1',150)).kind,'mistake');
  assert.equal((await sample(fen,'d5c7','d5c7',40)).kind,'best');
  const twoForks='r3k3/8/8/3N4/4N1r1/8/8/4K3 w - - 0 1';
  assert.equal((await sample(twoForks,'d5c7','e4f6',40)).kind,'good');
});
test('A mate threat can be tricky, but a checking offer alone is not',async()=>{
  const mate='6k1/5ppp/8/8/8/1P6/8/1R2K3 w - - 0 1';
  const threat=await sample(mate,'b1a1','e1d1',40);
  assert.equal(threat.motif,'угроза мата в один ход');
  assert.match(explainLocal(threat.position),/мат.*Ra8#/);
  const offer='4k3/5p2/8/8/2B5/8/P7/4K3 w - - 0 1';
  assert.equal((await sample(offer,'c4f7','e1d1',40)).kind,'good');
  const sound=await sample(offer,'c4f7','c4f7',0);
  assert.equal(sound.kind,'brilliant');
  assert.match(explainLocal(sound.position),/жертв.*слона.*Kxf7/i);
});
test('Brilliant uses the actual win-rate drop and accepts one Lichess line',async()=>{
  const fen='4k3/5p2/8/8/2B5/8/P7/4K3 w - - 0 1';
  assert.equal((await sample(fen,'c4f7','c4f7',43)).kind,'brilliant');
  assert.equal((await sample(fen,'c4f7','c4f7',44)).kind,'best');
  for(const [cp,kind] of [[-298,'brilliant'],[-299,'best']]){
    const scores=[[{cp,pv:['c4f7']}],[{cp:-cp,pv:[]}]];
    const [row]=await analyze([{fen},{uci:'c4f7'}],()=>scores.shift(),()=>{});
    assert.equal(row.kind,kind);
  }

  const position='2kr4/ppp5/6N1/8/6q1/3B4/PPP5/1K1R4 w - - 0 1';
  const nodes=[{fen:position,assessment:{source:'board',cp:1561,lines:[{moves:['d3f5']}]}},
    {uci:'d3f5',assessment:{source:'board',mate:12,lines:[{moves:['d8d7','f5g4']}]}}];
  const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(row.kind,'brilliant');
  assert.equal(row.position.sacrificeReply,'Qxf5');
});

test('A brilliant sacrifice shows the continuation and needs more than an optional win',async()=>{
  const fen='1r6/p1p1kppp/1np1p3/1r6/qB1P2P1/PR1R1Q1P/1KP2P2/8 b - - 8 25';
  const [rook]=await analyze([
    {fen,assessment:{source:'board',cp:0,lines:[{moves:['b5b4']}]}},
    {uci:'b5b4',assessment:{source:'board',cp:-2,lines:[{moves:['a3b4','b6c4','b2c3','c4d6']}]}}
  ],()=>assert.fail(),()=>{});
  assert.equal(rook.kind,'brilliant');
  assert.match(explainLocal(rook.position),/axb4.*Nc4\+ Kc3 Nd6/);

  const offer='4k3/5p2/8/8/2B5/8/P7/4K3 w - - 0 1';
  const review=async alternative=>{
    const [row]=await analyze([
      {fen:offer,assessment:{source:'board',cp:800,lines:[{moves:['c4f7']},{cp:alternative,moves:['e1d1']}]}},
      {uci:'c4f7',assessment:{source:'board',cp:800}}
    ],()=>assert.fail(),()=>{});
    return row.kind;
  };
  assert.equal(await review(700),'best');
  assert.equal(await review(0),'brilliant');
});

test('Brilliant accepts a non-winning alternative and a rook promotion that avoids stalemate',async()=>{
  const fen='4k3/5p2/8/8/2B5/8/P7/4K3 w - - 0 1';
  const winning=await sample(fen,'c4f7','e1d1',-400);
  assert.equal(winning.kind,'brilliant');
  assert.doesNotMatch(explainLocal(winning.position),/Лучше:/);

  const promotion='8/1P6/k7/8/K7/8/8/8 w - - 0 1';
  const nodes=[{fen:promotion,assessment:{source:'board',cp:600,lines:[{moves:['b7b8r']}]}},
    {uci:'b7b8r',assessment:{source:'board',cp:600}}];
  const [rook]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(rook.kind,'brilliant');
  assert.match(explainLocal(rook.position),/b8=Q.*пат/);
  const [queen]=await analyze([nodes[0],{uci:'b7b8q'}],()=>assert.fail(),()=>{});
  assert.notEqual(queen.kind,'brilliant');
});

test('A compensated offer can be brilliant, but an ordinary exchange is not',async()=>{
  const fen='4k3/8/8/2b5/8/2B5/5B1P/4K3 w - - 0 1';
  const exchange=await sample(fen,'c3d4','c3d4',0);
  assert.equal(exchange.kind,'best');
  const scores=[[{cp:0,pv:['c3d4']}],[{cp:0,pv:['c5d4','e1d2']}]];
  const [offer]=await analyze([{fen},{uci:'c3d4'}],()=>scores.shift(),()=>{});
  assert.equal(offer.kind,'brilliant');
  assert.match(explainLocal(offer.position),/жертв.*слона.*Bxd4/i);
});

test('Re1 offers the defended queen and another legal move loses to mate',async()=>{
  async function review(backRank,uci){
    const nodes=[
      {fen:`4r2k/5p1p/7P/4q3/8/8/1Q3PPP/${backRank} w - - 0 1`,
        assessment:{source:'board',mate:3,lines:[{moves:['b2e5','e8e5']}]}},
      {uci,assessment:{source:'board',mate:5,lines:[{moves:['f7f6','e1e5','f6e5']}]}}
    ];
    const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
    return row;
  }
  const row=await review('1R4K1','b1e1');
  assert.equal(row.kind,'brilliant');
  assert.match(explainLocal(row.position),/жертвуешь ферзя.*Qxb2.*Rxe8#/);
  assert.notEqual((await review('R5K1','a1e1')).kind,'brilliant');
});

test('A newly exposed piece can be compensated later in the engine line',async()=>{
  const fen='4r2k/5p1p/8/4q3/8/8/1B3PPP/1R4K1 w - - 0 1';
  const nodes=[{fen,assessment:{source:'board',cp:600,lines:[{moves:['b1e1']}]}},
    {uci:'b1e1',assessment:{source:'board',cp:590,lines:[{moves:['e5b2','e1e8','h8g7']}]}}];
  const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(row.kind,'brilliant');
  assert.match(explainLocal(row.position),/жертвуешь слона.*Qxb2/);
});

test('A pawn fork is not tricky if the opponent can take the pawn for free',async()=>{
  const defendedFork='4k3/8/8/3n1r2/8/4P3/8/4K3 w - - 0 1';
  const hangingFork='4k3/8/8/2nn1r2/8/4P3/8/4K3 w - - 0 1';
  assert.equal((await sample(defendedFork,'e3e4','e1d1',40)).kind,'tricky');
  assert.equal((await sample(hangingFork,'e3e4','e1d1',40)).kind,'good');
});

test('Qd4 is a tricky queen bait even with less than two points lost',async()=>{
  const fen='1k2r3/ppp2pp1/8/4q3/8/n4P2/PPP2QP1/K1R5 b - - 1 1';
  const nodes=[{fen,assessment:{source:'board',cp:-604,lines:[{moves:['a3c4']}]}},
    {uci:'e5d4',assessment:{source:'board',cp:-592,
      lines:[{moves:['f2d4','a3c2','a1b1','c2d4']}]}}];
  const [trap]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.ok(trap.loss<2);
  assert.equal(trap.kind,'tricky');
  assert.match(explainLocal(trap.position),/Qxd4.*Nxc2\+ Kb1 Nxd4/);
  nodes[0].assessment={source:'board',cp:-677,
    lines:[{moves:['e5e1','f2e1','e8e1','c1e1','a3c2','a1b1']}]};
  const [otherBest]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(otherBest.kind,'tricky');
  nodes[1].assessment.lines=[{moves:['f2f1','a3c4']}];
  const [declined]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(declined.kind,'tricky');
  assert.match(explainLocal(declined.position),/Qxd4.*Nxc2\+/);
  assert.match(explainLocal(declined.position),/Ответ по линии Lichess: Qf1/);
  nodes[0].assessment={source:'board',cp:-604,lines:[{moves:['a3c4']}]};
  nodes[0].fen=fen.replace('1k2r3','1k6');
  const [unconfirmed]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(unconfirmed.kind,'excellent');
});

test('A tricky bait can be taken in more than one way',async()=>{
  const fen='1k2r3/ppp2pp1/8/2B1q3/8/n4P2/PPP2QP1/K1R5 b - - 1 1';
  const position=new Chess(fen);
  position.move('Qd4');
  assert.deepEqual(position.moves().filter(san=>san.endsWith('xd4')),['Bxd4','Qxd4']);
  const nodes=[{fen,assessment:{source:'board',cp:-604,lines:[{moves:['a3c4']}]}},
    {uci:'e5d4',assessment:{source:'board',cp:-592,
      lines:[{moves:['f2d4','a3c2','a1b1','c2d4']}]}}];
  const [trap]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(trap.kind,'tricky');
  assert.match(explainLocal(trap.position),/Qxd4.*Nxc2\+ Kb1 Nxd4/);
});

test('A bait already in the best line does not earn Tricky',async()=>{
  const nodes=[
    {fen:'rn1qkbnr/p1p2ppp/b3p3/8/2pPP3/2N5/P4PPP/R1BQKBNR w KQkq - 0 7',
      assessment:{source:'board',cp:34,lines:[{moves:['g1f3','g8f6','f1c4','a6c4','d1a4','b8d7']}]}},
    {uci:'f1c4',assessment:{source:'board',cp:28,
      lines:[{moves:['a6c4','d1a4','b8d7','g1f3','c7c5','a4c4']}]}}
  ];
  const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(row.kind,'excellent');
  nodes[0].assessment.lines=[{moves:['g1f3','g8f6','a1b1','f8e7','f1c4','a6c4']}];
  nodes[1].assessment.lines=[{moves:['a6c4','d1a4','b8d7','a4c4','g8f6']}];
  const [truncated]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(truncated.kind,'excellent');
});

test('A quiet pawn fork after taking a knight can demonstrate a Tricky offer',async()=>{
  const [row]=await analyze([
    {fen:'r1bqk1nr/pppp1ppp/2n5/2b1p3/4P3/2P2N2/PP1P1PPP/RNBQKB1R w KQkq - 1 4',
      assessment:{source:'board',cp:114,lines:[{moves:['d2d4','e5d4','c3d4','c5b4','b1c3','g8f6']}]}},
    {uci:'f3e5',assessment:{source:'board',cp:48,
      lines:[{moves:['c6e5','d2d4','d7d5','d4c5','g8f6','e4d5']}]}}
  ],()=>assert.fail(),()=>{});
  assert.equal(row.kind,'tricky');
  assert.match(explainLocal(row.position),/Nxe5.*d4 d5 dxc5/);
});

test('Tricky sees an unsafe block, a bishop deflection, and an automatic recapture',async()=>{
  const cases=[
    ['6k1/1bBr1p1p/p2P1Rp1/1p1q4/8/5Q1P/PP3RPK/4r3 b - - 12 30',
      'd5e5',-15,'d5f3',-6,'f3f4',/Qg3.*Rh1\+ Kxh1 Qxg3/],
    ['5b2/1q3k1p/2n1pp2/4pN1N/1r1pP3/3P3P/Q4PP1/5RK1 w - - 8 26',
      'h5g7',0,'f5g3',0,'b7d7',/Bxg7.*Nd6\+.*Nxb7/],
    ['2kr2nr/pp3pbp/4q1p1/3Pn3/1Pp2Bb1/P1P2NP1/4QPBP/RN3RK1 b - - 0 14',
      'e5f3',65,'d8d5',119,'e2f3',/Bxf3.*Qxe2 Bxe2 Bxe2/]
  ];
  for(const [fen,uci,before,best,after,defense,note] of cases){
    const nodes=[
      {fen,assessment:{source:'board',cp:before,lines:[{moves:[best]}]}},
      {uci,assessment:{source:'board',cp:after,lines:[{moves:[defense]}]}}
    ];
    const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
    assert.equal(row.kind,'tricky',uci);
    assert.match(explainLocal(row.position),note);
  }
});

test('A backward knight move can be tricky when it traps the queen on a plausible escape',async()=>{
  const fen='1r2kbnr/ppp2ppp/n3b3/1N4P1/8/7N/PPqPQPBP/R1B1K2R w - - 0 11';
  const nodes=[
    {fen,assessment:{source:'board',cp:125,lines:[{moves:['b2b3','c2f5']}]}},
    {uci:'b5d4',assessment:{source:'board',cp:79,lines:[{moves:['c2c4','e2c4','e6c4']}]}}
  ];
  const [trap]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(trap.kind,'tricky');
  assert.match(explainLocal(trap.position),/Qg6.*Be4/);
  nodes[0].fen=fen.replace('1N4P1','1N6');
  const [escape]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(escape.kind,'good');
});

test('A new mate threat can justify leaving a previously attacked piece',async()=>{
  const nodes=[
    {fen:'r1b2rk1/pp2qpp1/4p3/2ppPBp1/8/4P1P1/PPP2PP1/R2QK2R w KQ - 4 17',
      assessment:{source:'board',mate:3,lines:[{moves:['d1h5','f7f6','h5h7','g8f7','f5g6']}]}},
    {uci:'d1h5',assessment:{source:'board',mate:2,
      lines:[{moves:['f7f6','h5h7','g8f7','f5g6']}]}}
  ];
  const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(row.kind,'brilliant');
  assert.match(explainLocal(row.position),/слона.*exf5.*Qh7#/);
});

test('A pinned knight cannot create a playable fork',async()=>{
  // Ne4 blocks a rook check, but taking either target exposes the king.
  const fen='4r1k1/8/8/2r3r1/8/2N2P2/8/4K3 w - - 0 1';
  const r=await sample(fen,'c3e4','c3e2',40);
  assert.equal(r.kind,'good');
  assert.doesNotMatch(explainLocal(r.position),/вилка/);
});
test('Miss depends on an opportunity created by the opponent',async()=>{
  const nodes=[{fen:new Chess().fen(),assessment:{source:'server',cp:0}},
    {uci:'a2a3',ply:1,assessment:{source:'server',cp:-400}},
    {uci:'a7a6',ply:2,assessment:{source:'server',cp:0}}];
  const rows=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.deepEqual(rows.map(r=>r.kind),['blunder','miss']);
  // The opponent can still have an edge while losing the winning opportunity.
  nodes[2].assessment.cp=-150;
  assert.equal((await analyze(nodes,()=>assert.fail(),()=>{}))[1].kind,'miss');
  nodes[2].assessment.cp=-320;
  assert.notEqual((await analyze(nodes,()=>assert.fail(),()=>{}))[1].kind,'miss');
});
test('Rating changes expected point loss',async()=>{
  const fen=new Chess().fen();
  assert.ok((await sample(fen,'a2a3','e2e4',120,900)).loss<(await sample(fen,'a2a3','e2e4',120,2100)).loss);
});

test('Great: recover equality or convert a new win without a server PV',async()=>{
  async function response(before,chance,after,best){
    const nodes=[{fen:new Chess().fen(),assessment:{source:'server',cp:before}},
      {uci:'a2a3',ply:1,assessment:{source:'server',cp:chance}},
      {uci:'a7a6',ply:2,assessment:{source:'server',cp:after,best}}];
    return (await analyze(nodes,()=>assert.fail(),()=>{}))[1].kind;
  }
  assert.equal(await response(400,0,10),'great');
  assert.equal(await response(0,-400,-395),'great');
  assert.equal(await response(400,0,10,'e7e5'),'excellent');
  assert.equal(await response(400,0,80),'inaccuracy');
  assert.equal(await response(0,0,0),'best');
});

test('A later forced mate overrides an earlier local recommendation',async()=>{
  const c=new Chess();
  c.move('f3');c.move('e5');
  const row=await sample(c.fen(),'g2g4','g2g4',10000);
  assert.equal(row.kind,'blunder');
  assert.match(explainLocal(row.position),/мат в один ход: Qh4#/);
});

test('A local first choice keeps its grade across a depth boundary',async()=>{
  const fen='8/pp4pp/2p5/R7/1k6/1R6/5PPP/6K1 b - - 0 40';
  const scores=[[{cp:-501,pv:['b4b3']}],[{cp:672,pv:['a5a7']}]];
  const [row]=await analyze([{fen},{uci:'b4b3'}],()=>scores.shift(),()=>{});
  assert.equal(row.kind,'best');
  assert.ok(row.searchLoss>5);
  assert.equal(row.loss,0);
});

test('Mate in one is visible even when the expected result barely changes',async()=>{
  const c=new Chess();
  for(const san of ['f3','e5'])c.move(san);
  const nodes=[{fen:c.fen(),assessment:{source:'server',cp:-1200}},
    {uci:'g2g4',assessment:{source:'server',mate:-1,best:'e2e4'}},
    {uci:'b8c6',assessment:{source:'server',cp:-1200,best:'d8h4'}}];
  const rows=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.deepEqual(rows.map(r=>r.kind),['inaccuracy','inaccuracy']);
  assert.ok(rows.every(r=>r.loss<2));
});

test('Server replay: preserve both sets of grades and the exact positions of severe moves',async()=>{
  const rows=await analyze(serverGame(),()=>assert.fail('complete server analysis'),()=>{});
  assert.equal(rows.length,87);
  assert.deepEqual(rows.map(r=>r.position.played),moves);
  const plies=filter=>rows.filter(filter).map(r=>r.ply);
  assert.deepEqual(plies(r=>r.mark==='blunder'),[26,27,28,29,32,33,34,37,38]);
  assert.deepEqual(plies(r=>r.kind==='blunder'||r.kind==='miss'),[26,27,28,29,32,33,34,37,38]);
  assert.deepEqual(plies(r=>r.kind==='mistake'),[]);
  assert.ok(rows[31].loss>19&&rows[31].loss<20);
  assert.deepEqual(plies(r=>r.kind==='inaccuracy'),[19,20,78]);
  assert.deepEqual(plies(r=>r.mark==='inaccuracy'),[19,20,78]);
  const {w,b}=gameAccuracy(rows);
  assert.deepEqual([w.toFixed(1),b.toFixed(1)],['76.0','69.4']);
  assert.match(explainLocal(rows[77].position),/мат за 9 ходов.*\nЛучше: Kf5/);
  assert.equal(rows[84].position.bestLine,'Rh8#');
  assert.notEqual(rows[84].kind,'best');
  assert.match(explainLocal(rows[84].position),/Rh8#.*за 5 ходов/);
  assert.equal(rows[86].kind,'best');
});

test('Browser review: all 70 moves, confirmed judgments and material losses',async()=>{
  const nodes=browserGame();
  const rows=await analyze(nodes,()=>assert.fail('complete review'),()=>{});
  assert.equal(rows.length,70);
  assert.equal(rows.filter(r=>r.mark).length,17);
  for(const r of rows){
    if(r.mark)assert.equal(r.kind==='miss'?'blunder':r.kind,r.mark,r.position.played);
    assert.ok(explainLocal(r.position).trim());
    assert.ok(r.position.bestLine,r.position.played);
  }
  const {w,b}=gameAccuracy(rows);
  assert.deepEqual([Math.round(w),Math.round(b)],[59,70]);
  assert.equal(rows[18].kind,'blunder');
  assert.equal(baseGrade(rows[18].loss),'mistake');
  assert.match(explainLocal(rows[18].position),/Nd5.*ферзя на e7/);
  assert.equal(rows[66].kind,'mistake');
  assert.match(explainLocal(rows[66].position),/мат за 4 хода.*\nЛучше: Rf1/);
  assert.equal(rows[58].kind,'forced');
  assert.equal(rows[69].kind,'best');
  for(const i of [46,48]){
    assert.equal(rows[i].kind,'good');
    assert.match(explainLocal(rows[i].position),i===46?/коня на d5: cxd5.*\nЛучше: Ne2/:/ферзя на g4: Bxg4.*\nЛучше: Nxf4/);
    // Same positions without completed review marks, using only the board.
    const pair=nodes.slice(i,i+2).map(n=>({...n,assessment:{...n.assessment,source:'board'}}));
    const [row]=await analyze(pair,()=>assert.fail(),()=>{});
    assert.equal(row.kind,'good');
  }
});

test('Live glyphs alone never override the classifier',async()=>{
  const nodes=browserGame();
  nodes[19].markSource='board';
  const [row]=await analyze(nodes.slice(0,20),()=>assert.fail(),()=>{},{from:19});
  assert.equal(row.kind,'mistake');
});

test('The last two plies need no worker when checkmate is a legal move',async()=>{
  const nodes=serverGame();
  for(const ply of [84,86,87])delete nodes[ply].assessment;
  const rows=await analyze(nodes,()=>assert.fail('mate in one is known'),()=>{});
  assert.equal(rows.length,87);
  for(const i of [83,85]){
    assert.equal(rows[i].position.mateAfter,-1);
    assert.equal(rows[i].position.reply,'Rh8#');
    assert.match(explainLocal(rows[i].position),/уже.*Rh8#/);
  }
  assert.equal(rows[86].position.mateBefore,1);
  assert.equal(rows[86].position.after,10000);
});

test('The harmonic mean uses the Lichess floor also for a near-zero move',()=>{
  for(const accuracy of [0,.5,1]){
    const row={color:'w',position:{before:0,after:0}};
    const {w}=gameAccuracy([{...row,accuracy},{...row,accuracy:100}]);
    assert.equal(w,((100+accuracy)/2+2/(1+1/100))/2);
  }
});

test('Allowing or losing a forced mate with a known alternative uses the mate thresholds',async()=>{
  for(const [cp,kind] of [[700,'blunder'],[701,'mistake'],[999,'mistake'],[1000,'inaccuracy']]){
    for(const [start,end] of [[{cp:-cp},{mate:-5}],[{mate:5},{cp}]]){
      const nodes=[{fen:new Chess().fen(),assessment:{source:'server',...start}},
        {uci:'a2a3',assessment:{source:'server',...end,best:'e2e4'}}];
      const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
      assert.equal(row.kind,kind);
    }
  }
});

test('Local coach names both targets of a knight fork and a loose queen',()=>{
  const fork=explainLocal({fen:'4k3/8/8/8/3n4/8/7P/R3K3 w - - 0 1',played:'h3',reply:'Nc2+'});
  assert.match(fork,/Nc2\+ — вилка!.*ладья на a1 и король на e1/);
  const loose=explainLocal({fen:'r3k3/8/8/8/8/8/7P/Q3K3 w - - 0 1',played:'h3',reply:'Rxa1+'});
  assert.match(loose,/забрать ферзя на a1/);
});
test('Server replay: short, specific hints even when the server omits its variation',async()=>{
  const rows=await analyze(serverGame(),()=>assert.fail(),()=>{});
  const hints=rows.map(r=>explainLocal(r.position));
  for(const [i,hint] of hints.entries()){
    assert.ok(hint.trim(),`Empty hint on ${i+1}: ${moves[i]}`);
    assert.ok(hint.split('\n').length<=2&&hint.length<180,hint);
    assert.doesNotMatch(hint,/п\. п\.|Stockfish|undefined|NaN/);
  }
  const at=i=>hints[i-1];
  assert.match(at(5),/ферзя на d5/);
  assert.match(at(6),/из-под удара/);
  assert.match(at(7),/слон.*f1.*g2/);
  assert.match(at(8),/d4.*e5|e5.*d4/);
  assert.match(at(19),/связывает коня на f3.*ферзём на d1.*\nЛучше: h3/);
  assert.match(at(27),/коня на f6.*\nЛучше: Qxf6/);
  assert.match(at(34),/ферзя на d7: Bxd7.*\nЛучше: h5/);
  assert.doesNotMatch(at(34),/вилка/);
  assert.match(at(58),/связывает коня на e3.*королём на f2/);
  assert.match(at(59),/превращения/);
  assert.match(at(70),/превращения/);
});
test('Captures, promotions, checks and castling name the correct pieces and squares',()=>{
  const fen='4k3/8/8/3pP3/8/8/P7/4K3 w - d6 0 1';
  assert.match(explainLocal({fen,played:'exd6'}),/на d5.*на проходе/);
  assert.match(explainLocal({fen:'4k3/P7/8/8/8/8/6p1/4K3 w - - 0 1',played:'a8=R+'}),/ладью.*шах/);
  assert.match(explainLocal({fen:'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1',played:'O-O-O'}),/c8.*d8/);
});

test('A pinned defender and a king on a guarded square cannot recapture',()=>{
  const hint=fen=>explainLocal({fen,played:'Kg2',classification:'Упущенная возможность',bestLine:'Rxd7'});
  // The bishop guards d7 and the rook on e1 pins the last defender on e7.
  assert.match(hint('4k3/3qr3/8/8/6B1/8/3R4/4R1K1 w - - 0 1'),/ферзя на d7 без ответного взятия/);
  assert.doesNotMatch(hint('4k3/3qr3/8/8/6B1/8/3R4/6K1 w - - 0 1'),/без ответного взятия/);
  assert.doesNotMatch(hint('4k3/3qr3/8/8/8/8/3R4/4R1K1 w - - 0 1'),/без ответного взятия/);
});

test('Threefold repetition needs the mainline history, and can be left unclaimed',async()=>{
  const c=new Chess(),nodes=[{fen:c.fen(),assessment:{source:'server',cp:15}}];
  for(const san of 'Nf3 Nf6 Ng1 Ng8 Nc3 Nc6 Nb1 Nb8'.split(' ')){
    const m=c.move(san);
    nodes.push({uci:m.lan,assessment:{source:'server',cp:15}});
  }
  delete nodes.at(-1).assessment;
  const run=()=>analyze(nodes,()=>assert.fail('No search for a final repetition'),()=>{});
  const rows=await run();
  assert.doesNotMatch(explainLocal(rows[3].position),/повторени|ничи/);
  assert.equal(rows.at(-1).position.after,0);
  assert.match(explainLocal(rows.at(-1).position),/троекратн.*повторени/i);
  nodes.at(-1).assessment={source:'server',cp:15};
  nodes.push({uci:c.move('e4').lan,assessment:{source:'server',cp:30}});
  const continued=await run();
  assert.equal(continued.length,9);
  assert.equal(continued[7].position.after,-15);
  assert.match(explainLocal(continued[7].position),/можно.*ничью/i);
  assert.doesNotMatch(explainLocal(continued[8].position),/повторени|ничи/);
});

test('The 50-move rule does not cut short an imported line or override mate',async()=>{
  const nodes=[{fen:'8/1k6/8/8/8/8/8/5R1K w - - 99 80',assessment:{source:'server',cp:0}},
    {uci:'f1d1',assessment:{source:'server',cp:0}},{uci:'b7c7'}];
  const rows=await analyze(nodes,()=>assert.fail(),()=>{});
  assert.equal(rows.length,2);
  assert.match(explainLocal(rows[0].position),/можно.*ничью.*50 ходов/i);
  assert.match(explainLocal(rows[1].position),/50 ходов/);
  const [mate]=await analyze([{fen:'6k1/5ppp/8/8/8/8/8/R3K3 w - - 99 80'},{uci:'a1a8'}],()=>assert.fail(),()=>{});
  assert.match(explainLocal(mate.position),/ставит мат/);
  assert.equal(mate.position.after,10000);
});

test('Mate distance from Lichess is relative to the player who moved',async()=>{
  for(const [color,mate] of [['w',-2],['b',2]]){
    const fen=`4k3/8/8/8/8/8/P6p/4K3 ${color} - - 0 1`;
    const nodes=[{fen,assessment:{source:'server',cp:0}},
      {uci:color==='w'?'a2a3':'e8d8',assessment:{source:'server',mate}}];
    const [row]=await analyze(nodes,()=>assert.fail(),()=>{});
    assert.match(explainLocal(row.position),/соперник может форсировать мат за 2 хода/);
  }
});

test('Compare a played second PV at the original depth without replacing the next score',async()=>{
  const game=new Chess();
  const scores=[[{cp:528,pv:['g1f3']},{cp:210,pv:['a2a3']}],[{cp:-78,pv:['e7e5']}]];
  const [row]=await analyze([{fen:game.fen()},{uci:'a2a3',ply:1}],()=>scores.shift(),()=>{});
  assert.equal(row.kind,'mistake');
  assert.equal(row.position.after,78);
});

test('Volatility and harmonic mean give one late blunder significant weight',async()=>{
  const game=new Chess();
  const nodes=[{fen:game.fen(),assessment:{source:'server',cp:15}}];
  for(const san of ['e4','e5','Nf3','Nc6','Bb5','a6','Ba4','Nf6','O-O','Be7','Re1','b5','Bb3','d6','c3','O-O','h3','Nb8','d4','Nbd7','a3']){
    const m=game.move(san);
    nodes.push({ply:nodes.length,uci:m.lan,assessment:{source:'server',cp:san==='a3'?-900:15}});
  }
  const rows=await analyze(nodes,()=>assert.fail(),()=>{});
  const {w,b}=gameAccuracy(rows);
  assert.ok(w>45&&w<55,`white accuracy ${w}`);
  assert.equal(b,100);
});

test('Server scores, best move and annotations work without a local engine',async()=>{
  const nodes=[
    {fen:new Chess().fen(),assessment:{source:'server',cp:15}},
    {uci:'e2e4',ply:1,assessment:{source:'server',cp:25}},
    {uci:'f7f6',ply:2,mark:2,assessment:{source:'server',cp:600,best:'e7e5'}},
    {uci:'d2d4',ply:3,mark:6,assessment:{source:'server',cp:400}},
    {uci:'g7g5',ply:4,mark:4,assessment:{source:'server',mate:1}},
    {uci:'d1h5',ply:5}
  ];
  const rows=await analyze(nodes,()=>assert.fail('unexpected local evaluation'),()=>{});
  assert.equal(rows.length,5);
  assert.deepEqual(rows.slice(1,4).map(r=>r.mark),['mistake','inaccuracy','blunder']);
  assert.deepEqual(rows.slice(1,4).map(r=>r.kind),['mistake','inaccuracy','mistake']);
  assert.equal(rows[1].position.before,-25);
  assert.equal(rows[1].position.after,-600);
  assert.equal(rows[1].position.bestLine,'e5');
  assert.equal(rows[3].position.after,-10000);
  assert.equal(rows[4].position.after,10000);
});

test('Missing scores alone trigger fallback; board scores keep White perspective',async()=>{
  const nodes=[
    {fen:new Chess().fen(),assessment:{source:'board',cp:0,lines:[{moves:['g1f3'],cp:0}]}},
    {uci:'a2a3',ply:1},
    {uci:'e7e5',ply:2,assessment:{source:'server',cp:-45}}
  ];
  let calls=0;
  const rows=await analyze(nodes,async()=>{calls++;return [{cp:35,pv:['d7d5']}]},()=>{});
  assert.equal(calls,1);
  assert.equal(rows[0].position.bestLine,'Nf3');
  assert.equal(rows[0].position.after,-35);
  assert.equal(rows[1].position.after,45);
  assert.equal(rows[1].source,'mixed');
});

// Fixed scores isolate the classifier from Stockfish version and depth.
for(const [before,after,expected] of [
  [465,163,'blunder'],
  [353,76,'blunder'],
  [-76,-423,'blunder'],
  [7,-290,'blunder'],
  [26,-465,'blunder'],
  [8,-398,'blunder'],
  [0,-10000,'blunder'],
  [-955,-10000,'good'],
  [-1100,-10000,'excellent'],
  [10000,500,'mistake'],
  [10000,1100,'excellent'],
  [448,257,'mistake'],
  [0,-150,'mistake'],
  [0,-376,'blunder'],
  [0,-377,'blunder'],
]){
  test(`${before} → ${after}: ${expected}`,async()=>{
    const game=new Chess();
    game.move('e4');
    game.move('e5');
    const positions=[[{cp:before,pv:['g1f3']}],[{cp:-after,pv:['g8f6']}]];
    const [row]=await analyze([{fen:game.fen()},{uci:'a2a3',ply:3}],async()=>positions.shift(),()=>{});
    assert.equal(row.kind,expected);
  });
}
