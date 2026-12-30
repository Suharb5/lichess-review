(() => {
  const analysis = () => {
    const a = window.site?.analysis ?? window.lichess?.analysis;
    if (!a?.mainline?.length || a.study || a.ongoing !== false ||
        !['standard','fromPosition'].includes(a.data?.game?.variant?.key)) return;
    return a;
  };
  window.addEventListener('lr-jump', e => {
    const a = analysis();
    if (a && Number.isInteger(e.detail)) {
      a.jumpToMain(e.detail);
      a.redraw();
    }
  });
  const hasMate=s=>Number.isFinite(s?.mate)&&s.mate!==0;
  const scored=s=>Number.isFinite(s?.cp)||hasMate(s);
  const ready=s=>scored(s)&&(s.depth>=12||hasMate(s)||s.bestmove&&s.bestmove!=='(none)');
  const movesOf=p=>typeof p?.moves==='string'?p.moves.trim().split(/\s+/).slice(0,6):p?.moves?.slice(0,6);
  const boardScore=s=>({
    source:'board',cp:s.cp,mate:s.mate,
    lines:s.pvs?.slice(0,2).map(p=>({cp:p.cp,mate:p.mate,moves:movesOf(p)}))
  });
  function cached(a,index,line=a.mainline){
    const node=line[index],server=node.eval,s=node.ceval;
    if(scored(server)){
      // The alternative to a mainline move is stored on the child. Keep
      // server grades independent of any other lines open on the board.
      const best=(node===a.mainline[index]?a.mainline:line)[index+1]?.eval?.best;
      let child=best&&node.children?.find(c=>c.comp&&c.uci===best);
      const moves=[];
      while(child?.uci&&moves.length<6){
        moves.push(child.uci);
        child=child.children?.find(c=>c.comp);
      }
      const pv=movesOf(server.pvs?.[0]);
      const lineMoves=pv?.length&&(!best||pv[0]===best)?pv:moves.length?moves:best?[best]:[];
      return {source:'server',cp:server.cp,mate:server.mate,best:server.best,
        lines:lineMoves.length?[{moves:lineMoves}]:undefined};
    }
    if(!scored(s)||s.fen&&s.fen!==node.fen||a.ceval?.engines?.external?.())return;
    // Ceval.start can succeed without emitting anything when the configured
    // search already finished, even at a depth below 12.
    if(ready(s)||s.pvs?.length&&a.ceval?.isFinished?.(a.ceval.search,node,false))return boardScore(s);
  }
  const allowed=(a,engine)=>engine?.start&&!engine.engines?.external?.()&&a.isCevalAllowed?.()!==false&&
    !a.practice&&!a.retro?.isSolving?.()&&!a.threatMode?.();
  // Only use the mainline or the variation currently open on the board.
  // Never jump the visible board or change the user's engine preferences.
  let owner,timer;
  function release(){
    clearInterval(timer);
    timer=null;
    if(!owner)return;
    const {a,engine,work}=owner;
    owner=null;
    if(analysis()!==a||a.ceval!==engine||engine.lastStarted!==work||engine.wasUnloadedByAnotherWindow)return;
    if(engine.reset)engine.reset();
    else engine.stopWorker?.();
    if(allowed(a,engine)&&a.cevalEnabled?.())a.startCevalIfEnabled?.();
  }
  window.addEventListener('lr-release',release);
  window.addEventListener('lr-board',e=>{
    if(timer)return;
    const {index,id,fen,variation}=JSON.parse(e.detail);
    const a=analysis(),engine=a?.ceval;
    const respond=(assessment,error)=>{
      clearInterval(timer);
      timer=null;
      window.dispatchEvent(new CustomEvent('lr-score',{detail:JSON.stringify({id,assessment,error})}));
    };
    const unavailable='Движок Lichess недоступен. Повторите разбор или запросите компьютерный анализ партии.';
    const changed='Позиция изменилась. Повторите разбор.';
    const currentLine=()=>variation?(a?.path===variation?a.nodeList:null):a?.mainline;
    if(!Number.isInteger(index)||currentLine()?.[index]?.fen!==fen)return respond(null,changed);
    const deadline=Date.now()+30000;
    let job,resumeAt=0,view,retriedIdle=false;
    function tick(){
      const line=currentLine();
      if(analysis()!==a||a.ceval!==engine||line?.[index]?.fen!==fen)return respond(null,changed);
      const score=cached(a,index,line);
      if(score)return respond(score);
      if(engine?.wasUnloadedByAnotherWindow)
        return respond(null,'Движок занят в другой вкладке. Когда он освободится, выберите ход на этой доске и повторите разбор.');
      if(!allowed(a,engine)||job&&engine.state===4 /* CevalState.Failed */)return respond(null,unavailable);
      const now=Date.now();
      const s=engine.curEval;
      if(job&&engine.lastStarted===job.work&&s!==job.previous&&s?.fen===fen&&ready(s))
        return respond(boardScore(s));
      if(now>=deadline)return respond(null,'Lichess не вернул оценку за 30 секунд. Повторите разбор.');
      if(job&&engine.lastStarted===job.work){
        // A stopped worker may be idle without a final evaluation.
        if(engine.state!==2 /* CevalState.Idle */||engine.download||now-job.start<2000)return;
        if(retriedIdle)return respond(null,unavailable);
        retriedIdle=true;
      }else if(job){
        // Lichess resets ceval on every jump, even with its switch off.
        // Wait for navigation to settle. Never replace an unrelated search.
        const replacement=engine.lastStarted;
        if(replacement&&(a.path===job.view||replacement.path!==a.path||replacement.threatMode))
          return respond(null,'На доске начат другой расчёт. Повторите разбор после его завершения.');
        if(!resumeAt||view!==a.path){
          view=a.path;
          resumeAt=now+180;
        }
        if(now<resumeAt)return;
      }
      const steps=line.slice(0,index+1);
      const path=steps.slice(1).map(n=>n.id).join('');
      if(s?.fen===fen&&ready(s)&&engine.lastStarted?.path===path&&!engine.lastStarted.threatMode)
        return respond(boardScore(s));
      if(!engine.start(path,steps,false))return respond(null,unavailable);
      job=owner={a,engine,work:engine.lastStarted,previous:s,start:now,view:a.path};
      resumeAt=0;
    }
    const check=()=>{try{tick()}catch{respond(null,unavailable)}};
    timer=setInterval(check,60);
    check();
  });
  let prev;
  setInterval(() => {
    const a = analysis();
    const ratings={};
    if(a)for(const p of [a.data.player,a.data.opponent]){
      if(p?.color)ratings[p.color]=p.rating??p.user?.rating;
    }
    function describe(line){
      let path='';
      return line.map(({id,fen,ply,uci,san,glyphs},i)=>{
        if(i)path+=id;
        const assessment=cached(a,i,line);
        const comp=glyphs?.find(g=>g.comp&&[2,4,6].includes(g.id));
        const live=assessment?.source==='board'&&a.settings?.showLiveAnnotations&&a.liveAnnotate?.get(path);
        return {id,fen,ply,uci,san,mark:comp?.id??live?.id,markSource:comp?'server':live?'board':undefined,
          rating:ratings[ply%2?'white':'black'],assessment};
      });
    }
    const branch=a?.nodeList?.some((n,i)=>i&&n.id!==a.mainline[i]?.id);
    const detail = JSON.stringify(a ? {
      nodes:describe(a.mainline),
      variation:branch?describe(a.nodeList):undefined,
      localReview:!!a.idbTree?.hasLocalAnalysis,
      path:a.path, black:a.bottomColor()==='black'
    } : null);
    if (detail!==prev) {
      prev=detail;
      window.dispatchEvent(new CustomEvent('lr-state',{detail}));
    }
  },300);
  window.addEventListener('lr-sync',()=>{prev=undefined});
})();
