(function () {
  'use strict';
  const data=globalThis.SCOREBOOK_DATA;
  const hits={ '1B':1,'2B':2,'3B':3,HR:4 };
  const outs=new Set(['GO','FO','LO','PO','DP','FC','SH','SF']);
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
  const playKind=play=>hits[play.code]?'hit':outs.has(play.code)?'out':'other';
  const baseMask=bases=>bases.reduce((mask,runner,i)=>mask+(runner?1<<i:0),0);
  const average=values=>values.reduce((n,x)=>n+x,0)/Math.max(1,values.length);

  function chance(game) {
    const {home,field,inning,scores,bases}=game;
    const diff=scores[home]-scores[1-home];
    if(game.done)return Number(diff>0);
    const half=field===home?0:1, mask=baseMask(bases), outs=clamp(game.outs,0,2);
    const key=[Math.min(10,inning),half,clamp(diff,-8,8),outs,mask].join(':');
    const seen=data.win[key];
    if(seen&&seen[1]>=6&&Math.abs(diff)<=8)return seen[0]/1000;
    const sameSituation=data.win[[Math.min(10,inning),half,clamp(diff,-8,8),outs,0].join(':')];
    const remaining=Math.max(.75,10-inning-(half?.5:0)-outs*.13);
    const potential=(bases[0]?.58:0)+(bases[1]?.82:0)+(bases[2]?1:0);
    const runEdge=(half?1:-1)*potential*(1-outs*.29);
    const model=1/(1+Math.exp(-(diff+runEdge+.12)/(.35+.58*Math.sqrt(remaining))));
    const prior=sameSituation&&Math.abs(diff)<=8?(.6*model+.4*sameSituation[0]/1000):model;
    return seen&&Math.abs(diff)<=8?(seen[0]*seen[1]/1000+prior*6)/(seen[1]+6):prior;
  }

  function start(game) {
    game.winTimeline=[{odds:chance(game),inning:1,half:0,play:null}];
    game.runCharges=[];
    resetEarnedTracks(game);
  }

  function noteSituation(game) {
    const odds=chance(game), half=game.field===game.home?0:1;
    const last=game.winTimeline.at(-1);
    if(last.odds!==odds||last.inning!==game.inning||last.half!==half)
      game.winTimeline.push({odds,inning:game.inning,half,play:null});
    return odds;
  }

  function notePlay(game, play, before) {
    const odds=chance(game);
    play.winAfter=odds;
    play.wpa=(odds-before)*(play.i===game.home?1:-1);
    game.winTimeline.push({odds,inning:play.inning,half:play.i===game.home?1:0,play});
  }

  function noteRun(game, seat, runner) {
    game.runCharges.push({seat,runner,charged:runner.pitcher.id,ofRecord:game.state[seat].arm.id,score:[...game.scores]});
  }

  function startEarnedTrack(game,arm) {
    game.earnedTracks.push({arm,outs:game.outs,bases:game.bases.slice()});
  }
  function resetEarnedTracks(game) {
    game.earnedTracks=[];
    startEarnedTrack(game,game.state[game.field].arm);
  }
  const scoringSnapshot=game=>({outs:game.outs,bases:game.bases.slice(),charges:game.runCharges.length});

  // Each pitcher gets a clean reconstruction from his entry into this half-inning.
  // A reliever cannot benefit from missed outs that occurred before he took over.
  function noteScoringPlay(game,before,code='',batter=null) {
    if(code==='PB')return;
    const made=game.bases;
    const scored=new Set(game.runCharges.slice(before.charges).map(run=>run.runner));
    const outDelta=game.outs-before.outs, hit=hits[code]??0;
    const retired=before.bases.slice().reverse().filter(r=>r&&!made.includes(r)&&!scored.has(r)).slice(0,outDelta);
    const forced=['BB','IBB','HBP','BUNT_HIT'].includes(code);
    for(const track of game.earnedTracks){
      if(track.outs>=3)continue;
      if(code==='E'){track.outs++;continue;}
      const bases=track.bases, next=[null,null,null];
      const retiredHere=retired.filter(r=>bases.includes(r));
      const batterOuts=outDelta-retired.length+Number(code==='FC'&&!retiredHere.length);
      const move=(r,to)=>{
        if(to<3)next[to]=r;
        else if(r.pitcher===track.arm&&!r.automatic)r.cleanScored=true;
      };
      if(forced){
        const [a,b,c]=bases;
        if(a&&b&&c)move(c,3);
        track.bases=[batter,a||b,a&&b?b:c];
        continue;
      }
      track.outs+=Math.max(0,batterOuts);
      if(!hit)track.outs+=retiredHere.length;
      if(track.outs>=3)continue;

      let occupied=3;
      for(let i=2;i>=0;i--){
        const r=bases[i];
        if(!r)continue;
        if(retiredHere.includes(r)){
          if(hit&&++track.outs>=3)break;
          continue;
        }
        const actual=before.bases.indexOf(r);
        const dest=scored.has(r)?3:made.indexOf(r);
        const advance=actual>=0&&dest>=0?dest-actual:0;
        const to=Math.min(occupied===3?3:occupied-1,i+Math.max(hit,advance,code==='SH'?1:0));
        move(r,to);
        if(to<3)occupied=to;
      }
      if(batter&&track.outs<3){
        if(hit)move(batter,hit-1);
        else if(code==='FC'&&retiredHere.length)move(batter,0);
      }
      track.bases=next;
    }
  }

  function contactValue(ball) {
    if(!ball||!Number.isFinite(ball.ev)||!Number.isFinite(ball.angle))return data.bunt;
    const ev=Math.floor(ball.ev/5), la=Math.floor(ball.angle/5), same=data.contact[`${ev}:${la}`];
    if(same&&same[1]>=15)return same[0]/1000;
    let weight=0,total=0;
    for(let de=-2;de<=2;de++)for(let da=-2;da<=2;da++){
      const row=data.contact[`${ev+de}:${la+da}`];
      if(!row)continue;
      const w=Math.min(row[1],50)/(1+de*de+da*da);
      weight+=w;total+=w*row[0];
    }
    return weight?total/(weight*1000):null;
  }

  const line=id=>({id,g:0,pa:0,ab:0,h:0,d:0,t:0,hr:0,tb:0,bb:0,hbp:0,k:0,sf:0,sh:0,r:0,rbi:0,xsum:0,xpa:0,outs:0,pc:0,er:0,w:0,l:0,hold:0,sv:0,bsv:0});
  function entry(rows,id){
    if(!rows.has(id))rows.set(id,line(id));
    return rows.get(id);
  }

  function addAppearance(row,play) {
    const {code,ball}=play, tb=hits[code]??0;
    row.pa++;
    if(code==='BB'||code==='IBB')row.bb++;
    else if(code==='HBP')row.hbp++;
    else if(code==='SF')row.sf++;
    else if(code==='SH')row.sh++;
    else row.ab++;
    row.h+=Number(tb>0);row.tb+=tb;
    if(tb===2)row.d++;
    if(tb===3)row.t++;
    if(tb===4)row.hr++;
    if(code==='K')row.k++;
    if(code==='IBB'||code==='SH')return;
    const expected=code==='BB'?data.walk:code==='HBP'?data.hbp:code==='K'?0:contactValue(ball);
    if(expected!=null&&Number.isFinite(expected)){row.xpa++;row.xsum+=expected;}
  }

  function decide(game) {
    const winner=Number(game.scores[1]>game.scores[0]), loser=1-winner;
    const swing=game.runCharges.findLast(run=>run.seat===winner&&run.score[winner]-run.score[loser]===1);
    const stints=game.state[winner].stints, finishing=stints.at(-1);
    let win=stints.find(arm=>arm.id===swing?.ofRecord);
    const effective=stints.slice(1).filter(arm=>arm.bf||arm.outs).sort((a,b)=>(b.outs-b.runs*3)-(a.outs-a.runs*3));
    if(win?.starter&&win.outs<15&&effective.length)win=effective[0];
    if(win&&!win.starter&&win.outs<3&&win.runs>0){
      win=effective.find(arm=>stints.indexOf(arm)>stints.indexOf(win)&&arm.outs>=3)??win;
    }
    const holds=new Set(), blown=new Set();
    let save=null;
    game.state.forEach(({stints},seat)=>{
      stints.forEach((arm,index)=>{
        if(arm.starter||arm.entryLead<=0)return;
        const next=stints[index+1];
        const saveSituation=arm.entryLead<=3||arm.entryLead<=arm.entryBases+2;
        const lostLead=game.runCharges.slice(arm.entryCharge,next?.entryCharge).some(run=>run.score[seat]<=run.score[1-seat]);
        if(saveSituation&&lostLead){blown.add(arm.id);return;}
        if(lostLead||!arm.outs||arm===win)return;
        if(next&&saveSituation)holds.add(arm.id);
        if(!next&&arm===finishing&&(arm.entryLead<=3&&arm.outs>=3||arm.entryLead<=arm.entryBases+2||arm.outs>=9))save=arm.id;
      });
    });
    return {winner,win:win?.id??null,loss:swing?.charged??null,save,holds,blown};
  }

  function summarize(game) {
    const bat=[new Map(),new Map()], pitch=[new Map(),new Map()];
    for(const play of game.plays){addAppearance(entry(bat[play.i],play.hitter),play);addAppearance(entry(pitch[1-play.i],play.pitcher),play);}
    for(const run of game.runCharges){
      if(run.runner.cleanScored)entry(pitch[1-run.seat],run.charged).er++;
    }
    const decisions=decide(game);
    game.state.forEach((state,seat)=>{
      for(const id of state.usedH){
        const row=entry(bat[seat],id), box=state.bat.get(id);
        row.g=1;row.r=box?.r??0;row.rbi=box?.rbi??0;
      }
      for(const stint of state.stints){
        if(!stint.bf&&!stint.outs&&!stint.runs&&!decisions.blown.has(stint.id))continue;
        const row=entry(pitch[seat],stint.id);
        row.g=1;row.outs=stint.outs;row.pc=stint.pc;row.r=stint.runs;
        if(seat===decisions.winner){row.w=Number(row.id===decisions.win);row.sv=Number(row.id===decisions.save);}
        else row.l=Number(row.id===decisions.loss);
        row.hold=Number(decisions.holds.has(row.id));row.bsv=Number(decisions.blown.has(row.id));
      }
    });
    return {bat,pitch,decisions};
  }

  function aggregate(games,group,seat) {
    const totals=new Map();
    for(const game of games)for(const src of game.stats[group][seat].values()){
      const result=entry(totals,src.id);
      for(const key of Object.keys(result))if(key!=='id')result[key]+=src[key]??0;
    }
    return totals;
  }

  function ops(row) {
    if(!row)return null;
    const obp=row.ab+row.bb+row.hbp+row.sf;
    return obp?(row.h+row.bb+row.hbp)/obp+(row.ab?row.tb/row.ab:0):null;
  }

  const expected=row=>row?.xpa?row.xsum/row.xpa:null;
  const era=row=>row?.outs?27*row.er/row.outs:null;
  const pitchingOPS=id=>data.pitcherOPS[id]!=null?data.pitcherOPS[id]/1000:null;
  function pitchingRates(id) {
    const row=data.pitcherRates?.[id];
    return row?[row[1]/row[0],row[2]/row[0]]:[null,null];
  }
  const turningPoints=game=>game.plays.slice().sort((a,b)=>Math.abs(b.wpa)-Math.abs(a.wpa)).slice(0,3);
  const gainingTeam=play=>play.wpa<0?1-play.i:play.i;
  const winColors=['#274969','#803523'];

  function drawWin(canvas,game,points) {
    if(!canvas)return;
    const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;
    const x=i=>55+(w-78)*i/Math.max(1,game.winTimeline.length-1);
    const y=odd=>25+(h-64)*(1-odd);
    ctx.clearRect(0,0,w,h);
    ctx.font='600 16px "Barlow Score", sans-serif';ctx.textAlign='right';
    for(const value of [0,.25,.5,.75,1]){
      ctx.fillStyle='#625441';ctx.fillText(Math.round(value*100)+'%',47,y(value)+5);
      ctx.strokeStyle=value===.5?'#9f8d70':'#dbcfb8';ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(x(0),y(value));ctx.lineTo(w-23,y(value));ctx.stroke();
    }
    ctx.textAlign='center';
    const labeled=new Set();
    game.winTimeline.forEach(({inning},i)=>{
      if(labeled.has(inning))return;
      labeled.add(inning);
      if(inning>=10&&inning%2===1||x(i)-x(0)<13&&i)return;
      ctx.fillStyle='#625441';ctx.fillText(String(inning)+'局',x(i),h-13);
    });
    for(const seat of [1-game.home,game.home]){
      ctx.strokeStyle=winColors[seat];ctx.lineWidth=2.8;ctx.setLineDash(seat===game.home?[]:[6,4]);ctx.beginPath();
      game.winTimeline.forEach(({odds},i)=>{
        const value=seat===game.home?odds:1-odds;
        if(i===0)ctx.moveTo(x(i),y(value));else ctx.lineTo(x(i),y(value));
      });
      ctx.stroke();
    }
    ctx.setLineDash([]);
    points.forEach((play,index)=>{
      const i=game.winTimeline.findIndex(p=>p.play===play);
      if(i<0)return;
      const seat=gainingTeam(play), odds=game.winTimeline[i].odds;
      const center=y(seat===game.home?odds:1-odds);
      ctx.beginPath();ctx.arc(x(i),center,11,0,Math.PI*2);ctx.fillStyle=winColors[seat];ctx.fill();
      ctx.fillStyle='#fff7e8';ctx.font='700 15px "Barlow Score", sans-serif';ctx.fillText(String(index+1),x(i),center+4.5);
    });
  }

  globalThis.GameScorebook={start,noteSituation,notePlay,noteRun,startEarnedTrack,resetEarnedTracks,scoringSnapshot,noteScoringPlay,
    summarize,aggregate,ops,expected,era,pitchingOPS,pitchingRates,turningPoints,gainingTeam,drawWin,playKind,chance,contactValue};
})();
