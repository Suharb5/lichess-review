import {Chess,SQUARES} from 'chess.js';

const value={p:1,n:3,b:3,r:5,q:9,k:0};
const name={p:'пешка',n:'конь',b:'слон',r:'ладья',q:'ферзь',k:'король'};
const object={p:'пешку',n:'коня',b:'слона',r:'ладью',q:'ферзя'};
const title=type=>name[type][0].toUpperCase()+name[type].slice(1);
const byValue=(a,b)=>value[b.type]-value[a.type];
const pieces=board=>board.board().flat().filter(Boolean);

// Check legal recaptures, since a pinned defender may only appear to defend.
function canTakeBack(move){
  const c=new Chess(move.after);
  return c.attackers(move.to).some(square=>c.moves({square,verbose:true}).some(m=>m.to===move.to&&m.captured));
}
function recoversMaterial(take,continuation,initialGain){
  if(continuation[0]!==take.lan)return false;
  const c=new Chess(take.after),color=c.turn();
  let net=initialGain-materialGain(take);
  for(const uci of continuation.slice(1)){
    const reply=c.move(uci);
    const gain=materialGain(reply);
    net+=reply.color===color?gain:-gain;
  }
  return net>=0||c.turn()!==color&&c.isCheckmate();
}
function acceptingCaptures(board,move,minimumLoss,continuation){
  const cost=value[move.piece]-(value[move.captured]||0);
  if(cost<minimumLoss||move.promotion||!board.isAttacked(move.to,board.turn()))return [];
  return board.moves({verbose:true}).filter(take=>{
    if(take.to!==move.to||!take.captured)return false;
    // A recapture may be available, but a sound forcing line can leave the
    // material on the board and use the opponent's capture another way.
    const playsElsewhere=continuation[0]===take.lan&&continuation[1]&&continuation[1].slice(2,4)!==take.to;
    const recovered=!playsElsewhere&&canTakeBack(take)?value[take.promotion||take.piece]:0;
    return cost-recovered>=minimumLoss;
  });
}
export function sacrifice(board,move,minimumLoss=2,continuation=[]){
  return acceptingCaptures(board,move,minimumLoss,continuation)[0];
}
function materialGain(move){
  return (value[move.captured]||0)+(move.promotion?value[move.promotion]-value.p:0);
}
function forcingRecovery(board,needed,depth,budget,first=false){
  if(depth===0||--budget.nodes<0)return;
  for(const move of board.moves({verbose:true})){
    const checking=/[+#]$/.test(move.san);
    const remaining=needed-materialGain(move);
    if(!checking&&(first||remaining>0))continue;
    if(move.san.endsWith('#'))return [move.san];
    const replies=new Chess(move.after).moves({verbose:true});
    let example=[];
    const succeeds=replies.length&&replies.every(reply=>{
      const need=remaining+materialGain(reply);
      if(need<=0)return true;
      if(!checking&&move.captured!=='q')return false;
      const follow=forcingRecovery(new Chess(reply.after),need,depth-1,budget);
      if(follow&&!example.length)example=[reply.san,...follow];
      return !!follow;
    });
    if(succeeds)return [move.san,...example];
  }
}
export function captureTrap(board,move,continuation,{verifyDeclined=true}={}){
  const takes=acceptingCaptures(board,move,2,continuation),gain=materialGain(move);
  const accepted=takes.find(take=>take.lan===continuation[0]);
  if(accepted&&continuation[1]&&recoversMaterial(accepted,continuation,gain)){
    const boardAfterCapture=new Chess(accepted.after);
    const line=continuation.slice(1).map(uci=>boardAfterCapture.move(uci));
    if(/[+#]$/.test(line[0].san)||threats(new Chess(line[0].after),line[0]).includes('вилка')){
      const last=line.findLastIndex(move=>materialGain(move)||move.san.endsWith('#'));
      return [accepted.san,...line.slice(0,Math.max(1,last+1)).map(move=>move.san)];
    }
  }
  if(!verifyDeclined)return;
  // The best engine line can decline the bait. Verify a short forcing
  // response to accepting it using legal checks, captures and mates.
  const budget={nodes:180};
  if(value[move.piece]-gain<2||move.promotion)return;
  for(const take of board.moves({verbose:true}).filter(reply=>reply.to===move.to&&reply.captured)){
    const needed=materialGain(take)-gain+(takes.some(option=>option.lan===take.lan)?0:2);
    const line=forcingRecovery(new Chess(take.after),needed,4,budget,true);
    if(line)return [take.san,...line];
  }
}
export function checkReplyTrap(board,move,bestReply){
  if(!board.inCheck()||!bestReply)return;
  const replies=board.moves({verbose:true});
  if(replies.length<2)return;
  const best=replies.find(reply=>reply.lan===bestReply);
  if(!best)return;
  // Prefer a different way of responding with the piece used in the best defense.
  const candidates=replies.sort((a,b)=>Number(b.from===best.from)-Number(a.from===best.from));
  const budget={nodes:180};
  for(const reply of candidates){
    if(reply.lan===bestReply||reply.piece==='k')continue;
    // Test an interposition or the natural recapture on the checking square.
    if(reply.captured&&reply.to!==move.to)continue;
    const needed=2+materialGain(reply)-materialGain(move);
    const line=forcingRecovery(new Chess(reply.after),needed,3,budget);
    if(line)return [reply.san,...line];
  }
}
export function queenEscapeTrap(board,move,bestReply){
  if(board.inCheck()||!bestReply)return;
  const queen=board.findPiece({color:board.turn(),type:'q'})
    .find(square=>board.attackers(square,move.color).includes(move.to));
  if(!queen)return;
  const budget={nodes:280};
  for(const escape of board.moves({square:queen,verbose:true})){
    if(escape.lan===bestReply||escape.captured||/[+#]$/.test(escape.san))continue;
    const escaped=new Chess(escape.after);
    // The trap needs a new, quiet attack, rather than a queen already left en prise.
    if(escaped.isAttacked(escape.to,move.color))continue;
    for(const attack of escaped.moves({verbose:true})){
      if(attack.captured||/[+#]$/.test(attack.san))continue;
      const attacked=new Chess(attack.after);
      if(!attacked.attackers(escape.to,move.color).includes(attack.to))continue;
      const replies=attacked.moves({verbose:true}).filter(reply=>
        reply.from===escape.to||reply.to===attack.to&&reply.captured);
      if(!replies.some(reply=>reply.from===escape.to))continue;
      // The queen cannot escape directly or remove the attacker safely.
      // An interposition may still defend, so this is pressure, not a forced win.
      const defended=replies.some(reply=>!forcingRecovery(new Chess(reply.after),3+materialGain(reply),3,budget));
      if(!defended)return [escape.san,attack.san];
    }
  }
}
export function brilliantSacrifice(board,move,continuation){
  if(move.piece!=='p'){
    const direct=sacrifice(board,move,1,continuation);
    if(direct)return direct;
  }
  const before=new Chess(move.before);
  if(before.inCheck())return;
  const hadMate=before.moves().some(san=>san.endsWith('#'));
  before.setTurn(board.turn());
  const gain=value[move.captured]||0;
  return board.moves({verbose:true}).find(take=>{
    if(take.to===move.to||!take.captured||take.captured==='p'||value[take.captured]<=gain||canTakeBack(take))return false;
    const old=before.moves({square:take.from,verbose:true}).find(reply=>reply.lan===take.lan);
    const mate=new Chess(take.after).moves().some(san=>san.endsWith('#'));
    if(old&&!canTakeBack(old))return !hadMate&&mate&&!!mateThreat(board,move);
    // Taking the newly exposed piece must allow mate or a concrete
    // recovery of material in the engine's continuation.
    return mate||recoversMaterial(take,continuation,gain);
  });
}
export function hasLosingAlternative(move){
  const before=new Chess(move.before);
  return before.moves({verbose:true}).some(candidate=>{
    if(candidate.lan===move.lan)return false;
    const board=new Chess(candidate.after);
    return board.moves({verbose:true}).some(check=>{
      if(check.san.endsWith('#'))return true;
      if(!check.san.endsWith('+'))return false;
      const replies=new Chess(check.after).moves({verbose:true});
      return replies.length>0&&replies.every(reply=>new Chess(reply.after).moves().some(san=>san.endsWith('#')));
    });
  });
}
function forkTargets(board,move){
  const targets=pieces(board).filter(p=>p.color!==move.color&&p.type!=='p'&&
    board.attackers(p.square,move.color).includes(move.to)&&
    (p.type==='k'||!board.isAttacked(p.square,p.color)||
      move.piece!=='k'&&value[p.type]>value[move.promotion||move.piece]));
  if(targets.length<2||move.piece==='k')return targets;
  // An absolutely pinned piece cannot take two targets on different lines.
  const c=new Chess(board.fen());
  c.remove(move.to);
  const [king]=c.findPiece({color:move.color,type:'k'});
  return c.isAttacked(king,board.turn())?[]:targets;
}
function mateThreat(board,move){
  if(board.inCheck())return;
  const pass=new Chess(board.fen());
  pass.setTurn(move.color);
  return pass.moves().find(san=>san.endsWith('#'));
}
export function threats(board,move){
  const motifs=[];
  const offered=sacrifice(board,move);
  if(offered)motifs.push('жертва фигуры');
  if(!offered&&forkTargets(board,move).length>=2){
    const safeCapture=board.moves({verbose:true}).some(take=>
      take.to===move.to&&take.captured&&(!canTakeBack(take)||value[take.promotion||take.piece]<=value[take.captured]));
    if(!safeCapture)motifs.push('вилка');
  }
  if(mateThreat(board,move))motifs.push('угроза мата в один ход');
  return motifs;
}
export function forkHint(board,move){
  const targets=forkTargets(board,move);
  if(targets.length<2)return '';
  const list=targets.map(p=>`${name[p.type]} на ${p.square}`);
  const last=list.pop();
  return `вилка! Под ударом ${list.join(', ')} и ${last}.`;
}

// Look for one blocker between a sliding piece and a king or queen.
// Only report lines opened by this move or a newly placed attacker/target.
function pinHint(board,move,against){
  const all=pieces(board);
  const color=against?board.turn():move.color;
  for(const slider of all.filter(p=>p.color===color&&'brq'.includes(p.type))){
    for(const back of all.filter(p=>p.color!==color&&'kq'.includes(p.type))){
      const dx=back.square.charCodeAt(0)-slider.square.charCodeAt(0);
      const dy=back.square[1]-slider.square[1];
      const diagonal=dx!==0&&dy!==0;
      if(diagonal?slider.type==='r'||Math.abs(dx)!==Math.abs(dy):slider.type==='b')continue;
      if(back.type==='q'&&slider.type==='q')continue;
      const ray=[];
      for(let i=1;i<Math.max(Math.abs(dx),Math.abs(dy));i++){
        ray.push(String.fromCharCode(slider.square.charCodeAt(0)+i*Math.sign(dx))+
          (Number(slider.square[1])+i*Math.sign(dy)));
      }
      if(slider.square!==move.to&&back.square!==move.to&&!ray.includes(move.from)&&!ray.includes(move.to))continue;
      const blockers=ray.filter(s=>board.get(s));
      if(blockers.length!==1)continue;
      const at=blockers[0],victim=board.get(at);
      if(victim.color===color||victim.type==='k'||victim.type==='q'&&back.type==='q'||
          victim.type==='p'&&!dx)continue;
      const behind=back.type==='k'?'королём':'ферзём';
      return `${title(slider.type)} с ${slider.square} связывает ${object[victim.type]} на ${at} с ${behind} на ${back.square}.`;
    }
  }
}

export function replyHint(board,move,san,penalty,continuation=[]){
  if(san){
    const c=new Chess(board.fen()),reply=c.move(san);
    if(reply.to===move.to&&reply.captured&&reply.piece!=='k'&&
        value[reply.captured]>(value[move.captured]||0)+value[reply.promotion||reply.piece])
      return `Соперник может забрать ${object[reply.captured]} на ${reply.to}: ${san}.`;
    const fork=forkHint(c,reply);
    if(fork)return `У соперника есть ${san} — ${fork}`;
    if(reply.captured&&reply.captured!=='p'&&!canTakeBack(reply)&&
        (!move.captured||value[reply.captured]>value[move.captured]||penalty&&reply.to!==move.to)){
      const hint=`Соперник может забрать ${object[reply.captured]} на ${reply.to}: ${san}.`;
      if(!penalty&&value[reply.captured]>=value.r&&/[x+=#]/.test(continuation[0]??''))
        return `${hint} По линии Lichess далее ${continuation.join(' ')}.`;
      return hint;
    }
    if(reply.captured&&move.captured&&value[reply.captured]===value[move.captured]&&reply.to===move.to)
      return `Размен: на ${move.san} соперник отвечает ${san}.`;
  }
  if(!penalty)return;
  const pin=pinHint(board,move,true);
  if(pin)return pin;
  // Server analysis often omits the reply. A legal, unrecapturable capture
  // is a concrete possibility, not necessarily the best continuation.
  const takes=board.moves({verbose:true}).filter(m=>m.captured&&m.captured!=='p');
  const loose=takes.filter(m=>m.to!==move.to||value[m.captured]>(value[move.captured]||0))
    .sort((a,b)=>value[b.captured]-value[a.captured]).find(m=>!canTakeBack(m));
  if(loose)return `Соперник может забрать ${object[loose.captured]} на ${loose.to}: ${loose.san}.`;
  if(move.captured&&takes.some(m=>m.to===move.to))return `В ответ соперник может забрать ${object[move.promotion||move.piece]} на ${move.to}.`;
  if(san)return `Сильный ответ соперника: ${san}.`;
}
export function missHint(candidate){
  if(candidate?.captured&&candidate.captured!=='p'&&!canTakeBack(candidate))
    return `Можно было забрать ${object[candidate.captured]} на ${candidate.to} без ответного взятия.`;
  return 'Ты упустил шанс на выигрыш.';
}
export function alternativeIdea(board,move){
  const fork=forkHint(board,move);
  if(fork)return fork;
  if(move.captured||move.piece==='k'||board.inCheck())return '';
  const c=new Chess(board.fen());
  c.setTurn(move.color);
  const attack=c.moves({square:move.to,verbose:true}).find(m=>m.captured==='q');
  return attack?`нападение на ферзя на ${attack.to}.`:'';
}
export function moveHint(board,move,motif,sacrificeReply,continuation=''){
  const {color,piece,from,to,captured,promotion,san}=move;
  if(motif==='жертва фигуры'){
    const take=sacrificeReply?new Chess(board.fen()).move(sacrificeReply):sacrifice(board,move);
    if(take){
      const afterTake=new Chess(take.after);
      const mate=afterTake.moves().find(reply=>reply.endsWith('#'));
      const hint=`Ты жертвуешь ${object[take.captured]}: соперник может ответить ${take.san}.`;
      if(mate)return `${hint} Тогда ${mate}.`;
      const needed=materialGain(take)-materialGain(move);
      const [first,...rest]=continuation.split(' ');
      const line=first===take.san&&rest.length?rest.slice(0,3):
        needed>0&&forcingRecovery(afterTake,needed,3,{nodes:80});
      return line?`${hint} Пример продолжения: ${line.join(' ')}.`:hint;
    }
  }
  const fork=forkHint(board,move);
  if(fork&&motif!=='угроза мата в один ход')return `${san} — ${fork}`;
  const threat=mateThreat(board,move);
  if(threat)return `Если соперник не защитится, ты ставишь мат ходом ${threat}.`;
  const check=board.inCheck()?' с шахом':'';
  if(promotion)return `Пешка на ${to} превращается в ${object[promotion]}${check}.`;
  if(move.isEnPassant())return `Ты забираешь пешку на ${to[0]+from[1]} на проходе${check}.`;
  if(captured)return `Ты забираешь ${object[captured]} на ${to}${check}.`;
  if(move.isKingsideCastle()||move.isQueensideCastle()){
    const rook=(move.isKingsideCastle()?'f':'d')+to[1];
    return `Рокировка уводит короля на ${to} и выводит ладью на ${rook}${check}.`;
  }
  if(check)return `${san} даёт шах. Сопернику нужно защитить короля.`;
  const before=new Chess(move.before);
  if(before.inCheck())return piece==='k'?`Король уходит из-под шаха на ${to}.`:`${title(piece)} на ${to} закрывает короля от шаха.`;
  const pin=pinHint(board,move,false);
  if(pin)return pin;
  const enemy=board.turn();
  if(piece==='p'){
    const steps=Math.abs((color==='w'?8:1)-to[1]);
    const passed=!board.findPiece({color:enemy,type:'p'}).some(s=>
      Math.abs(s.charCodeAt(0)-to.charCodeAt(0))<=1&&(s[1]-to[1])*(color==='w'?1:-1)>0);
    if(passed&&steps<=2)return `Проходная пешка на ${to} в ${steps===1?'одном шаге':'двух шагах'} от превращения.`;
  }
  const who=title(piece),controls=s=>board.attackers(s,color).includes(to);
  const nearby=pieces(board).filter(p=>p.type!=='k'&&controls(p.square)).sort(byValue);
  const attack=nearby.find(p=>p.color===enemy);
  const escape=before.isAttacked(from,enemy)&&!board.isAttacked(to,enemy);
  if(escape&&piece!=='p'&&(!attack||value[attack.type]<value[piece]))
    return `${who} уходит из-под удара с ${from} на ${to}.`;
  if(attack)return `${who} с ${to} нападает на ${object[attack.type]} на ${attack.square}.`;
  const center=['d4','e4','d5','e5'].filter(controls);
  const protect=nearby.find(p=>board.isAttacked(p.square,enemy))??(center.length<2&&nearby[0]);
  if(protect)return `${who} с ${to} защищает ${object[protect.type]} на ${protect.square}.`;
  if(piece==='p'){
    const bishop=board.attackers(from,color).find(s=>board.get(s).type==='b');
    if(bishop)return `Ход ${san} открывает слону с ${bishop} путь на ${from}.`;
  }
  const fields=center.length?center:SQUARES.filter(controls);
  if(fields.length)return `${who} с ${to} контролирует ${fields.slice(0,2).join(' и ')}.`;
  return `${who} переходит с ${from} на ${to}.`;
}
