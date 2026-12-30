import {Chess,DEFAULT_POSITION} from 'chess.js';
import {brilliantSacrifice,captureTrap,checkReplyTrap,queenEscapeTrap,hasLosingAlternative,threats,alternativeIdea,replyHint,missHint,moveHint} from './tactics.js';
import names from './book.json' with {type:'json'};
const book=new Set(names);
export const labels={
  brilliant:'Блестящий',great:'Отличный',book:'Книжный',best:'Лучший',
  excellent:'Превосходный',good:'Хороший',tricky:'Хитрый ход',forced:'Вынужденный',
  inaccuracy:'Неточность',mistake:'Ошибка',miss:'Упущенная возможность',blunder:'Зевок'
};
const chances=cp=>100/(1+Math.exp(-0.00368208*cp));
const winPercent=cp=>chances(Math.max(-1000,Math.min(1000,cp)));
const moveAccuracy=loss=>Math.min(100,Math.max(0,103.1668100711649*Math.exp(-0.04354415386753951*loss)-2.166924740191411));
// Lichess AccuracyPercent.gameAccuracy: volatility weights use White's viewpoint.
export function gameAccuracy(rows){
  if(!rows.length)return {};
  const first=rows[0];
  const points=[winPercent(first.position.before*(first.color==='w'?1:-1))];
  for(const r of rows)points.push(winPercent(r.position.after*(r.color==='w'?1:-1)));
  const size=Math.max(2,Math.min(8,Math.floor(rows.length/10)));
  const totals={};
  rows.forEach(({color,accuracy},i)=>{
    const end=Math.max(size,i+2),window=points.slice(end-size,end);
    const mean=window.reduce((s,n)=>s+n,0)/size;
    const deviation=Math.sqrt(window.reduce((s,n)=>s+(n-mean)**2,0)/size);
    const weight=Math.max(.5,Math.min(12,deviation));
    const t=totals[color]??={sum:0,weights:0,inverse:0,count:0};
    t.sum+=weight*accuracy;t.weights+=weight;t.inverse+=1/Math.max(1,accuracy);t.count++;
  });
  return Object.fromEntries(Object.entries(totals).map(([color,t])=>[color,(t.sum/t.weights+t.count/t.inverse)/2]));
}
// Approximation only: the rating calibration is not published by Chess.com.
const skill=rating=>Number.isFinite(rating)?Math.max(-1,Math.min(1,(rating-1500)/1000)):0;
const expected=(cp,rating)=>Math.abs(cp)===10000?(cp>0?100:0):chances(cp*(1+.3*skill(rating)));
export function baseGrade(loss){
  return loss>=20?'blunder':loss>=10?'mistake':loss>=5?'inaccuracy':
    loss>=2?'good':loss>0?'excellent':'best';
}
function sanLine(fen,pv){
  const chess=new Chess(fen);
  return pv.map(m=>chess.move(m).san).join(' ');
}
const lichessMarks={2:'mistake',4:'blunder',6:'inaccuracy'};
// Lichess scores use White's perspective. The engine adapter uses side-to-move.
function whiteScore(score){
  if(Number.isFinite(score?.mate)&&score.mate!==0)return Math.sign(score.mate)*10000;
  return Number.isFinite(score?.cp)?score.cp:null;
}
// Lichess also uses king-to-rook castling in engine variations.
function standardUci(chess,uci){
  return chess.get(uci.slice(0,2))?.type==='k'
    ? uci.replace(/^e([18])h\1$/,'e$1g$1').replace(/^e([18])a\1$/,'e$1c$1')
    : uci;
}
function legalPv(fen,moves){
  if(!moves?.[0])return [];
  const c=new Chess(fen),pv=[];
  for(const uci of moves??[]){
    if(typeof uci!=='string'||!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))break;
    try{pv.push(c.move(standardUci(c,uci)).lan)}catch{break}
  }
  return pv;
}
async function positionAt(nodes,i,chess,evaluate){
  let data=nodes[i].assessment;
  const fen=chess.fen(),sign=chess.turn()==='w'?1:-1;
  const legal=chess.moves(),forced=legal.length===1;
  const mate=legal.find(s=>s.endsWith('#'));
  const server=data?.source==='server'&&whiteScore(data)!==null;
  // SAN already identifies every legal checkmate. A server #1 sometimes
  // has no PV; without a server score this also avoids a needless search.
  if(mate&&(!server||data.mate===sign)){
    const pv=[new Chess(fen).move(mate).lan];
    return {forced,lines:[{cp:10000,mate:1,pv}],source:server?'server':'rules'};
  }
  if(whiteScore(data)===null){
    const result=await evaluate(fen,i);
    if(Array.isArray(result))return {forced,lines:result,source:'local'};
    data=result;
  }
  const score=whiteScore(data);
  if(score===null)throw Error('Lichess не вернул оценку позиции.');
  // Server eval.best is stored on the child, naming the alternative to that move.
  const best=legalPv(fen,[nodes[i+1]?.assessment?.best]);
  const pv=legalPv(fen,data.lines?.[0]?.moves);
  const lines=[{cp:sign*score,mate:data.mate?sign*data.mate:null,pv:best.length&&best[0]!==pv[0]?best:pv}];
  const second=whiteScore(data.lines?.[1]);
  if(second!==null&&data.source==='board')lines.push({cp:sign*second,pv:legalPv(fen,data.lines[1].moves)});
  return {forced,lines,source:data.source};
}
const brilliantWinRate=cp=>Math.abs(cp)===10000?(cp>0?100:0):winPercent(cp);
function queenStalemate(move){
  if(!move.promotion||move.promotion==='q')return false;
  const queen=new Chess(move.before);
  const promotion=queen.move({from:move.from,to:move.to,promotion:'q'});
  return queen.isStalemate()?promotion.san:null;
}
function brilliantMove(board,move,top,second,after,reply){
  const winRate=brilliantWinRate(after),before=brilliantWinRate(top.cp);
  if(winRate<25||before-winRate>4)return false;
  const first=top.pv[0]===move.lan;
  if(!first&&winRate<75)return false;
  if(first&&second?.pv[0]&&second.pv[0]!==move.lan&&brilliantWinRate(second.cp)>=75)return false;
  const queen=move.promotion&&[top,second].find(line=>line?.pv[0]===move.from+move.to+'q');
  const stalemate=queenStalemate(move);
  const idea=move.promotion?move.promotion!=='q'&&(stalemate||queen&&winRate-brilliantWinRate(queen.cp)>4):
    brilliantSacrifice(board,move,reply);
  if(!idea)return false;
  if(first)return idea;
  const nonWinningAlternative=[top,second].some(line=>
    line?.pv[0]&&line.pv[0]!==move.lan&&brilliantWinRate(line.cp)<75);
  return (nonWinningAlternative||stalemate||hasLosingAlternative(move))&&idea;
}
function grade({loss,best,forced,opening,move,board,previous,top,second,rating,after}){
  if(forced)return 'forced';
  if(board.isCheckmate())return 'best';
  if(opening&&loss<5)return 'book';
  const strength=skill(rating);
  const score=cp=>expected(cp,rating);
  const winning=cp=>score(cp)>=75;
  const prior=previous&&score(-previous.position.before);
  const opportunity=previous?.loss>=10&&prior<75&&winning(top.cp);
  if(opportunity&&!winning(after)&&loss>=10)return 'miss';
  const recapture=move.captured&&previous?.captured&&previous.to===move.to;
  // Server analysis often provides scores without naming a best move.
  // Only infer a successful conversion when there is no contrary PV.
  const precise=best||(!top.pv.length&&loss<2);
  const recovery=previous?.loss>=10&&prior<=25&&score(top.cp)>=45&&score(top.cp)<=55;
  const onlyGood=second?.pv?.length&&score(top.cp)-score(second.cp)>=12+4*strength;
  if(precise&&!recapture&&score(after)>=45&&
    ((best&&onlyGood)||(opportunity&&winning(after))||recovery))return 'great';
  // A later search can improve the score even when another move led the PV.
  if(!loss&&!best&&top.pv.length)return 'excellent';
  return baseGrade(loss);
}
// Once the expected result saturates, distinguish allowing/losing mate
// from merely changing its distance. See Lichess tree/Advice.scala.
function mateGrade(top,played,after,mateAfter,loss){
  if(top.mate>0&&mateAfter>=top.mate)return top.mate===1?'good':'excellent';
  if(top.mate<0&&mateAfter<0&&mateAfter>top.mate)return 'good';
  const allowed=!top.mate&&mateAfter<0;
  const lost=top.mate>0&&after!==10000;
  if(!allowed&&!lost)return;
  if(top.pv[0]&&top.pv[0]!==played){
    const margin=allowed?-top.cp:after;
    return margin>999?'inaccuracy':margin>700?'mistake':'blunder';
  }
  // No confirmed alternative: keep the normal loss thresholds, but avoid
  // praising a move for which the score has just changed to a forced mate.
  if(loss<5)return 'inaccuracy';
}
function sharesTrap(fen,pv,trap,playedBoard){
  const line=sanLine(fen,pv).split(' ');
  if(line.some((san,i)=>san===trap[0]&&line[i+1]===trap[1]))return true;
  if(line.at(-1)!==trap[0])return false;
  // The PV can end at the trigger. Check that the same continuation
  // remains legal before treating this as a different idea.
  const board=new Chess(fen);
  for(const uci of pv)board.move(uci);
  const original=new Chess(playedBoard.fen());
  original.move(trap[0]);
  try{
    for(const san of trap.slice(1))board.move(original.move(san).lan);
    return true;
  }catch{return false;}
}
function trickyReason(board,move,top,previous,after,rating,kind,reply){
  if(!top.pv[0]||top.pv[0]===move.lan||move.promotion||
    (move.captured&&previous?.captured&&previous.to===move.to))return;
  const chance=expected(after,rating);
  const backwards=(move.to[1]-move.from[1])*(move.color==='w'?1:-1)<0;
  const queenTrap=chance>=45&&(!backwards||!new Chess(move.before).isAttacked(move.from,board.turn()))&&
    queenEscapeTrap(board,move,reply[0]);
  if(backwards&&!queenTrap)return;
  const trap=queenTrap||(chance>=45&&captureTrap(board,move,reply))||
    (chance>=35&&checkReplyTrap(board,move,reply[0]));
  if(kind==='excellent'&&!trap)return;
  const alternative=new Chess(move.before);
  const other=alternative.move(top.pv[0]);
  // The best line may put off the same bait by a tempo. In that case the
  // identical capture and counter are not a new problem for the opponent.
  if(trap&&!captureTrap(alternative,other,top.pv.slice(1),{verifyDeclined:false})&&
    !checkReplyTrap(alternative,other,top.pv[1])&&!sharesTrap(move.before,top.pv,trap,board)&&
    (!queenTrap||!queenEscapeTrap(alternative,other,top.pv[1])))
    return {motif:queenTrap?'ловушка на ферзя':'ловушка со взятием',trap};
  if(kind==='excellent'||backwards)return;
  // An offer needs a concrete trap. A check on its own does not show
  // what makes taking the piece a difficult decision.
  const motifs=threats(board,move).filter(m=>m!=='жертва фигуры');
  if(!motifs.length)return;
  const shared=threats(alternative,other);
  const motif=motifs.find(motif=>!shared.includes(motif));
  if(motif)return {motif};
}
// Reuse each deeper score on both sides of a move boundary.
export async function analyzeVerified(nodes,evaluate,progress){
  const cache=new Map();
  const local=async fen=>{
    if(!cache.has(fen))cache.set(fen,await evaluate(fen,false));
    return cache.get(fen);
  };
  const rows=await analyze(nodes,local,progress);
  const check=new Set();
  for(const r of rows){
    if(r.source!=='local'||r.searchLoss<5)continue;
    const same=r.position.bestLine.split(' ')[0]===r.position.played;
    if(!same&&r.loss<8)continue;
    const c=new Chess(r.position.fen);
    c.move(r.position.played);
    for(const fen of [r.position.fen,c.fen()]){
      if(cache.has(fen))check.add(fen);
    }
  }
  if(!check.size)return rows;
  for(const fen of check)cache.set(fen,await evaluate(fen,true));
  return analyze(nodes,local,()=>{});
}
// Input: mainline including its starting position. Scores are relative to side to move.
export async function analyze(nodes,evaluate,progress,{from=1,previous:prior}={}){
  const chess=new Chess(nodes[0].fen);
  // Replay only the rules for the prefix of a variation. This preserves
  // repetition and opening history without asking for unrelated scores.
  let prefix='';
  for(let i=1;i<from;i++){
    const move=chess.move(standardUci(chess,nodes[i].uci));
    prefix=(prefix+' '+move.san).trim();
  }
  let prev=await positionAt(nodes,from-1,chess,evaluate);
  const rows=[];
  for(let i=from;i<nodes.length;i++){
    const node=nodes[i];
    const fen=chess.fen(),forced=prev.forced;
    const uci=standardUci(chess,node.uci);
    const move=chess.move(uci);
    prefix=(prefix+' '+move.san).trim();
    // A threefold repetition or 50-move draw can go unclaimed in imported PGNs.
    const mate=chess.isCheckmate();
    const claim=chess.isThreefoldRepetition()?'threefold':chess.isDrawByFiftyMoves()?'fifty':null;
    const ended=mate||chess.isStalemate()||chess.isInsufficientMaterial()||
      (i===nodes.length-1&&claim);
    const current=ended?{lines:[{cp:mate?-10000:0,pv:[]}],source:'result'}:
      await positionAt(nodes,i,chess,evaluate);
    const next=current.lines;
    const [top,second]=prev.lines;
    const mark=lichessMarks[node.mark];
    const before=top.cp, after=0-next[0].cp;
    // Compare both candidate moves at the same depth. Keep the actual next
    // position score for the graph, accuracy and the opponent's next move.
    const comparable=!ended&&prev.source===current.source&&prev.source!=='server'&&
      second?.pv?.[0]===uci&&Math.abs(after)!==10000&&Math.abs(second.cp)!==10000;
    const playedScore=comparable?second.cp:after;
    const rating=node.rating;
    const rawLoss=Math.max(0,expected(before,rating)-expected(playedScore,rating));
    // A changed centipawn score at the next search is not evidence that
    // another move was better. Keep the swing for verification and accuracy.
    const sameSearch=prev.source!=='server'&&prev.source===current.source&&
      Math.abs(before)<10000&&Math.abs(after)<10000;
    const best=mate||top.pv[0]===uci&&(sameSearch||rawLoss<5)&&
      !(after===-10000&&before!==-10000);
    const loss=best||forced?0:rawLoss;
    const previous=rows.at(-1)??prior;
    const brilliant=!forced&&(!ended||mate)&&brilliantMove(chess,move,top,second,after,next[0].pv);
    let kind=brilliant?'brilliant':grade({loss,best,forced,move,board:chess,previous,top,second,rating,
      after:playedScore,opening:nodes[0].fen===DEFAULT_POSITION&&book.has(prefix)});
    const mateAfter=next[0].mate?-next[0].mate:null;
    if(!forced&&!ended&&!brilliant&&kind!=='miss')kind=mateGrade(top,uci,after,mateAfter,loss)??kind;
    const markSource=mark?(node.markSource??node.assessment?.source):undefined;
    // A completed computer review has priority over estimated cutoffs.
    // Keep a missed win as the specific subtype of a Lichess blunder.
    const confirmed=markSource==='server'&&prev.source==='server'&&current.source==='server'&&
      !(mateAfter==null&&chess.moves().some(s=>s.endsWith('#')))&&
      top.pv[0]&&top.pv[0]!==uci&&!forced&&!ended;
    if(confirmed&&!(kind==='miss'&&mark==='blunder'))kind=mark;
    const tactical=!confirmed&&!top.mate&&!mateAfter&&!ended&&['excellent','good','inaccuracy'].includes(kind)&&
      trickyReason(chess,move,top,previous,playedScore,rating,kind,next[0].pv);
    const motif=tactical?.motif;
    if(motif)kind='tricky';
    const position={fen,played:move.san,classification:labels[kind],before,after,
      mateBefore:top.mate||null,mateAfter,
      bestLine:sanLine(fen,top.pv),reply:sanLine(chess.fen(),next[0].pv)};
    if(kind==='brilliant'&&brilliant.san)position.sacrificeReply=brilliant.san;
    if(motif)position.motif=motif;
    if(tactical?.trap)position.trap=tactical.trap;
    // A standalone FEN cannot show how often this position has occurred.
    if(claim&&!mate)position.drawClaim=claim;
    const sources=ended?[prev.source]:[prev.source,current.source];
    const source=!sources.includes('local')?'lichess':sources.every(s=>s==='local')?'local':'mixed';
    const row={kind,position,color:move.color,to:move.to,ply:node.ply,source,sources,
      markSource,
      loss,searchLoss:forced?0:rawLoss,mark,motif,captured:move.captured,
      accuracy:moveAccuracy(winPercent(before)-winPercent(after))};
    rows.push(row);
    progress(row);
    prev=current;
    if(ended)break;
  }
  return rows;
}
function mateDistance(n){
  const word=n%100>=11&&n%100<=14?'ходов':n%10===1?'ход':[2,3,4].includes(n%10)?'хода':'ходов';
  return `за ${n} ${word}`;
}
export function explainLocal({fen,played,bestLine='',reply='',before,after,mateBefore,mateAfter,classification,motif,drawClaim,sacrificeReply,trap}){
  const c=new Chess(fen);
  const forced=c.moves().length===1;
  const move=c.move(played);
  const avoidedStalemate=classification===labels.brilliant&&queenStalemate(move);
  if(avoidedStalemate){
    const idea=c.isCheckmate()?`${played} ставит мат.`:`${played} сохраняет шансы.`;
    return `${idea} Превращение в ферзя (${avoidedStalemate}) привело бы к пату.`;
  }
  if(c.isCheckmate())return `${played} ставит мат. У соперника нет защиты от шаха.`;
  if(c.isStalemate())return `После ${played} пат: у соперника нет ходов, а король не под шахом.`;
  if(c.isInsufficientMaterial())return `После ${played} ничья: для мата не хватает материала.`;
  if(drawClaim==='threefold')return `После ${played} можно требовать ничью из-за троекратного повторения позиции.`;
  if(c.isDrawByFiftyMoves())return `После ${played} можно требовать ничью: обе стороны сделали по 50 ходов без взятий и ходов пешками.`;
  const best=bestLine.split(' ')[0];
  const alternative=!forced&&best&&best!==played&&
    ![labels.book,labels.best,labels.brilliant].includes(classification);
  const alt=alternative?new Chess(fen):null,candidate=alt?.move(best);
  const firstReply=reply.split(' ')[0];
  const immediate=firstReply.endsWith('#')?firstReply:c.moves().find(s=>s.endsWith('#'));
  if(mateBefore===1&&mateAfter>0&&best.endsWith('#'))
    return `Можно было сразу поставить мат: ${best}. После ${played} остаётся мат ${mateDistance(mateAfter)}.`;
  let hint;
  if(immediate&&mateBefore<0)hint=`Мат уже был неизбежен. Теперь соперник ставит его ходом ${immediate}.`;
  else if(immediate)hint=`После ${played} тебе грозит мат в один ход: ${immediate}.`;
  else if(mateAfter<0)hint=`После ${played} соперник может форсировать мат ${mateDistance(-mateAfter)}.`;
  else if(mateAfter>0){
    hint=`После ${played} ты можешь форсировать мат ${mateDistance(mateAfter)}.`;
    if(sacrificeReply){
      hint=moveHint(c,move,'жертва фигуры',sacrificeReply,reply)+'\n'+hint;
    }
  }
  else if(after<=-10000&&before>-10000)hint=`После ${played} соперник может поставить мат.`;
  else if(mateBefore>0&&after<10000)hint=`Ты мог поставить мат ${mateDistance(mateBefore)}, но после ${played} движок уже не видит форсированного мата.`;
  else if(forced)hint=`${played} — единственный допустимый ход.`;
  else if(before>=10000&&after<10000)hint=`${played} упускает форсированный мат по оценке движка.`;
  else if(classification===labels.miss)hint=missHint(candidate);
  else if(trap){
    const [take,...counter]=trap;
    hint=motif==='ловушка на ферзя'?`После ${take} ход ${counter[0]} снова нападает на ферзя. У него нет безопасного прямого отхода.`:
      `Ловушка: на ${take} следует ${counter.join(' ')}.`;
    if(firstReply&&firstReply!==take)hint+=`\nОтвет по линии Lichess: ${firstReply}.`;
  }
  else if(classification===labels.brilliant||classification===labels.tricky)
    hint=moveHint(c,move,motif||'жертва фигуры',sacrificeReply,reply);
  else{
    const penalty=[labels.blunder,labels.mistake,labels.inaccuracy].includes(classification);
    hint=replyHint(c,move,firstReply,penalty,reply.split(' ').slice(1,3));
    if(!hint&&before>=100&&after<=-100)hint=`После ${played} преимущество переходит к сопернику.`;
    hint??=moveHint(c,move);
  }
  if(!candidate)return hint;
  const idea=alternativeIdea(alt,candidate);
  const alternativeSan=trap?.[0]===best?`${fen.split(' ').at(-1)}${move.color==='w'?'.':'…'}${best}`:best;
  return `${hint}\nЛучше: ${alternativeSan}${idea?` — ${idea}`:'.'}`;
}
export async function fillLines(position,evaluate){
  const c=new Chess(position.fen);
  c.move(position.played);
  if(c.isGameOver())return position;
  const top=position.bestLine?null:(await evaluate(position.fen))[0];
  const bestLine=position.bestLine||sanLine(position.fen,top.pv);
  const next=position.reply?null:(await evaluate(c.fen()))[0];
  const reply=position.reply||(next?sanLine(c.fen(),next.pv):'');
  return {...position,bestLine,reply,mateBefore:position.mateBefore??top?.mate,
    mateAfter:position.mateAfter??(next?.mate?-next.mate:null)};
}
