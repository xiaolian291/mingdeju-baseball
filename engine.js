(function () {
  'use strict';
  const journal=globalThis.GameScorebook;
  const POS = ['C','1B','2B','3B','SS','LF','CF','RF','DH'];
  const BASE = [.43,.22,.30,.05];
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
  const count = (a,fn) => a.reduce((n,x)=>n+Number(fn(x)),0);
  const sum = a => a.reduce((n,x)=>n+x,0);
  const weight = (a,rng) => {
    let x=rng()*sum(a);
    for (let i=0;i<a.length-1;i++) if ((x-=a[i])<0) return i;
    return a.length-1;
  };
  function shuffled(items,rng) {
    const a=[...items];
    for (let i=a.length-1;i>0;i--) {
      const j=Math.floor(rng()*(i+1));
      [a[i],a[j]]=[a[j],a[i]];
    }
    return a;
  }
  const battingSide = (h,p) => h.side==='S'?(p.hand==='L'?'R':'L'):h.side==='L'?'L':'R';
  const roleOf = (slot) => slot==='SP'||slot==='P'?'P':'H';
  function fits(player,slot) {
    if (slot==='SP') return !!player.pitcher?.sp;
    if (slot==='P') return !!player.pitcher?.rp;
    if (slot==='DH'||slot==='BN') return !!player.hitter;
    return !!player.hitter?.pos[slot];
  }
  function teamSlots(team) {
    return [...POS,...Array(team.hitters-9).fill('BN'),...Array(5).fill('SP'),...Array(21-team.hitters).fill('P')];
  }
  function unassignedRoster(team,seat) {
    const locks=team.slotLocks??new Map();
    const pinned=new Set(locks.values());
    return {
      slots:teamSlots(team).flatMap((slot,index)=>locks.has(index)?[]:[{slot,index,seat}]),
      entries:team.roster.filter(r=>!pinned.has(r.player.id)),
    };
  }
  function matchSlots(slots,candidates) {
    const owners=new Array(candidates.length).fill(-1);
    const eligible=slots.map(({seat,slot})=>candidates.flatMap((r,i)=>
      (r.seat==null||r.seat===seat)&&(!r.role||r.role===roleOf(slot))&&fits(r.player,slot)?[i]:[]));
    const order=slots.map((_,i)=>i).sort((a,b)=>eligible[a].length-eligible[b].length);
    function move(s,seen) {
      for (const i of eligible[s]) {
        if (seen.has(i)) continue;
        seen.add(i);
        if (owners[i]<0||move(owners[i],seen)) {owners[i]=s;return true;}
      }
      return false;
    }
    let filled=0;
    for (const s of order) filled+=Number(move(s,new Set()));
    const assignments=new Map(owners.flatMap((s,i)=>s<0?[]:[[s,candidates[i].player.id]]));
    return {filled,assignments};
  }
  function rosterNeeds(teams,available,entry) {
    const groups=teams.map(unassignedRoster);
    const slots=groups.flatMap(group=>group.slots);
    const owned=groups.flatMap((group,seat)=>group.entries.map(r=>({...r,seat})));
    if (entry) owned.push(entry);
    const ids=new Set(teams.flatMap(t=>t.roster.map(r=>r.player.id)));
    if (entry) ids.add(entry.player.id);
    const occupants=new Array(slots.length).fill(null);
    function place(candidate,seen) {
      for (let i=0;i<slots.length;i++) {
        const {seat,slot}=slots[i];
        if (seen.has(i)||candidate.seat!=null&&candidate.seat!==seat||
          candidate.role&&candidate.role!==roleOf(slot)||!fits(candidate.player,slot)) continue;
        seen.add(i);
        if (!occupants[i]||place(occupants[i],seen)) {occupants[i]=candidate;return true;}
      }
      return false;
    }
    for (const r of owned) if (!place(r,new Set())) return false;
    let filled=owned.length;
    for (const player of available) {
      if (filled===slots.length) break;
      if (!ids.has(player.id)&&place({player},new Set())) filled++;
    }
    return filled===slots.length;
  }
  const candidateRoles = p => [p.hitter?'H':null,p.pitcher?'P':null].filter(Boolean);
  function roleOptions(d,i,p) {
    const t=d.teams[i];
    if (t.roster.length>=26||t.bank<=0) return [];
    const {slots,entries:owned}=unassignedRoster(t,i);
    return candidateRoles(p).filter(role=>{
      const entry={player:p,role,seat:i};
      return matchSlots(slots,[...owned,entry]).filled===owned.length+1&&rosterNeeds(d.teams,d.available,entry);
    });
  }
  const capBid = (d,i) => Math.max(0,d.teams[i].bank-25+d.teams[i].roster.length);
  const nominationLimits={tickets:56,skips:2};
  const nominationRequiredPools=Object.freeze(['elite','original','role']);
  function openDraft(players, settings, rng=Math.random) {
    const teams=settings.teams.map(t=>({...t,roster:[],bank:settings.budget}));
    const boardMode=settings.draftMode==='board';
    let draftPlayers=players;
    if (boardMode) {
      const byId=new Map(players.map(p=>[p.id,p]));
      for (const player of globalThis.MLB_DATA?.players??[]) {
        if (!byId.has(player.id)&&player.pools.some(pool=>nominationRequiredPools.includes(pool))) byId.set(player.id,player);
      }
      draftPlayers=[...byId.values()];
    }
    const available=shuffled(draftPlayers,rng);
    if (!rosterNeeds(teams,available)) throw Error('所選球員池無法讓雙方補齊守位、五個先發名額與牛棚名額。');
    const d={teams,available,deck:[...available],passed:[],board:[],lot:null,turn:0,leader:null,price:0,number:0,
      mode:boardMode?'board':'blind',phase:'bid',nominator:null,skipsRemaining:boardMode?teams.map(()=>nominationLimits.skips):null,
      lotMax:boardMode?nominationLimits.tickets:Math.max(52,settings.lots),log:[],done:false,rng,options:[[],[]]};
    advanceLot(d);
    return d;
  }
  // Can some team still roster this player and pay $1 for him?
  const usable=(d,p)=>[0,1].some(i=>capBid(d,i)>=1&&roleOptions(d,i,p).length>0);
  // The draw (as in the original): the first player in the shuffled deck that a team can still use comes up; the others
  // keep their place. Every open spot on a 26-man roster is required here, so "can still use" is the whole test. When
  // nothing left in the deck fills a hole, players who went unsold or never came up are shuffled back in.
  function drawNext(d) {
    let k=d.deck.findIndex(p=>usable(d,p));
    if (k<0) {
      const held=new Set([...d.deck,...d.board.map(c=>c.player)].map(p=>p.id));
      const back=shuffled(d.available.filter(p=>!held.has(p.id)&&usable(d,p)),d.rng);
      if (back.length) {
        d.deck.push(...back);
        d.passed=d.passed.filter(p=>!back.includes(p));
        d.log.unshift('牌堆裡沒有能補缺的球員，放回 '+back.length+' 位之前流標或還沒抽到的球員');
      }
      k=d.deck.findIndex(p=>usable(d,p));
    }
    return k<0?null:d.deck.splice(k,1)[0];
  }
  function advanceLot(d) {
    d.lot=null;
    if (d.teams.every(t=>t.roster.length===26)) {d.done=true;d.board=[];return;}
    if (d.mode==='board') {
      if(d.number>=d.lotMax)throw Error('三選一籤數已達上限。');
      return refillBoard(d);
    }
    const p=drawNext(d);
    if (!p) throw Error('可用的球員不足以補齊陣容。請重新選擇球員池。');
    d.number++;
    const opts=[0,1].map(i=>capBid(d,i)>=1?roleOptions(d,i,p):[]);
    const first=(d.number-1)%2;
    Object.assign(d,{lot:p,options:opts,turn:opts[first].length?first:1-first,leader:null,price:0,bidRole:null,rejected:[],phase:'bid'});
  }
  // Each nomination is one shared round. After the auction, return cards
  // left unpicked for two rounds (or no longer usable) to the bottom of the deck.
  function refillBoard(d) {
    d.board=d.board.filter(c=>{
      const stale=c.skipped>=2, keep=!stale&&usable(d,c.player);
      if (!keep) {
        d.deck.push(c.player);
        if (stale) d.log.unshift(c.player.name+' 連續兩輪無人提名，放回牌庫底部');
      }
      return keep;
    });
    while (d.board.length<3) {
      const p=drawNext(d);
      if (!p) break;
      d.board.push({player:p,skipped:0});
    }
    if (!d.board.length) throw Error('可用的球員不足以補齊陣容。請重新選擇球員池。');
    const can=i=>capBid(d,i)>=1&&d.board.some(c=>roleOptions(d,i,c.player).length>0);
    const first=d.number%2;
    Object.assign(d,{phase:'nominate',nominator:can(first)?first:1-first,leader:null,price:0,bidRole:null,rejected:[],options:[[],[]]});
    d.turn=d.nominator;
  }
  const nominationChoices=d=>d.phase!=='nominate'?[]:
    d.board.map(c=>({player:c.player,skipped:c.skipped,roles:capBid(d,d.nominator)>=1?roleOptions(d,d.nominator,c.player):[]}));
  const canSkipNomination=d=>!d.done&&d.mode==='board'&&d.phase==='nominate'&&d.skipsRemaining[d.nominator]>0&&
    d.number+d.teams.reduce((remaining,team)=>remaining+26-team.roster.length,0)<d.lotMax;
  function skipNomination(d) {
    if(!canSkipNomination(d))return false;
    const seat=d.nominator;
    d.skipsRemaining[seat]--;
    d.number++;
    d.deck.push(...d.board.map(card=>card.player));
    d.board=[];
    d.log.unshift(`${d.teams[seat].name} 跳過第 ${d.number} 籤，候選全數放回牌底，剩餘 ${d.skipsRemaining[seat]} 次`);
    advanceLot(d);
    return true;
  }
  function nominate(d,id,price=1,role) {
    if (d.done||d.phase!=='nominate'||d.number>=d.lotMax) return false;
    const i=d.nominator, card=d.board.find(c=>c.player.id===id);
    if (!card) return false;
    const roles=roleOptions(d,i,card.player);
    role??=roles[0];
    if (!roles.includes(role)||!Number.isInteger(price)||price<1||price>capBid(d,i)) return false;
    for (const c of d.board) if (c!==card) c.skipped++;
    d.board=d.board.filter(c=>c!==card);
    d.number++;
    const opts=[0,1].map(j=>capBid(d,j)>=1?roleOptions(d,j,card.player):[]), other=1-i;
    Object.assign(d,{lot:card.player,options:opts,phase:'bid',leader:i,price,bidRole:role,rejected:[],turn:other});
    d.log.unshift(d.teams[i].name+' 提名 '+card.player.name+'，開價 $'+price);
    if (!opts[other].length||capBid(d,other)<=price) award(d,i,price,role);
    return true;
  }
  function award(d,seat,price,role) {
    const team=d.teams[seat], player=d.lot;
    team.bank-=price;
    team.roster.push({player,role,price});
    d.available=d.available.filter(p=>p.id!==player.id);
    d.log.unshift(team.name+' 以 $'+price+' 簽下 '+player.name);
    advanceLot(d);
  }
  // Past the ticket limit a side that can still use the player may not pass on the opening bid (as in the original).
  const mustBid=d=>!d.done&&d.phase==='bid'&&d.number>d.lotMax&&d.leader==null&&d.options[d.turn].length>0;
  function bid(d,price,role=d.options[d.turn][0]) {
    if (d.done||d.phase!=='bid'||!Number.isInteger(price)||price<=d.price||price>capBid(d,d.turn)||!d.options[d.turn].includes(role)) return false;
    d.price=price;d.leader=d.turn;d.bidRole=role;
    const other=1-d.turn;
    if (!d.options[other].length||d.rejected.includes(other)||capBid(d,other)<=price) award(d,d.turn,price,role);
    else d.turn=other;
    return true;
  }
  function pass(d) {
    if (d.done||d.phase!=='bid'||mustBid(d)) return false;
    if (d.leader!=null) {award(d,d.leader,d.price,d.bidRole);return true;}
    d.rejected.push(d.turn);
    const other=1-d.turn;
    if (d.options[other].length&&!d.rejected.includes(other)) {d.turn=other;return true;}
    d.log.unshift(d.lot.name+' 流標');
    // a player some team can still use goes back to the bottom of the deck
    if (usable(d,d.lot)) d.deck.push(d.lot); else d.passed.push(d.lot);
    advanceLot(d);
    return true;
  }
  function hittingQuality(p) {
    const h=p.hitter;
    if (!h) return -Infinity;
    return (h.data.L.xhit+h.data.R.xhit)*110+(h.data.L.rates[1]+h.data.R.rates[1])*45
      -(h.data.L.rates[0]+h.data.R.rates[0])*31+(h.hr||0)*.40;
  }
  function pitchingQuality(p,side='R') {
    const s=p.pitcher?.data[side];
    return s ? 92*s.rates[0]-110*s.rates[1]-65*s.xhit : -100;
  }
  function draftUtility(t,player,r) {
    if (r==='H') {
      const regular=t.roster.filter(x=>x.role==='H');
      const need=!regular.some(x=>x.player.hitter.main===player.hitter.main);
      return (hittingQuality(player)-55)*.65+(need?5:0);
    }
    const missing=Math.max(0,5-count(t.roster,x=>x.role==='P'&&x.player.pitcher.sp));
    return (pitchingQuality(player)+10)*.65+(player.pitcher.sp&&missing?5:0)+(bullpenRole(player)==='LRP'?2:0);
  }
  // The computer nominates the card it values most relative to what the other side would pay for it: a player it wants
  // and the opponent cannot use comes up first, so it is bought cheaply.
  function aiNominate(d) {
    const i=d.nominator, other=1-i;
    const value=(seat,p,roles)=>Math.max(...roles.map(r=>draftUtility(d.teams[seat],p,r)));
    let best=null;
    for (const c of nominationChoices(d)) {
      if (!c.roles.length) continue;
      const theirs=capBid(d,other)>=1?roleOptions(d,other,c.player):[];
      const score=value(i,c.player,c.roles)-(theirs.length?.4*value(other,c.player,theirs):-3);
      if (!best||score>best.score) best={c,score,role:c.roles.slice().sort((a,b)=>draftUtility(d.teams[i],c.player,b)-draftUtility(d.teams[i],c.player,a))[0]};
    }
    if (best) nominate(d,best.c.player.id,1,best.role);
  }
  function aiDraft(d) {
    if (d.done) return;
    if (d.phase==='nominate') return aiNominate(d);
    const player=d.lot, t=d.teams[d.turn];
    const role=d.options[d.turn].slice().sort((a,b)=>draftUtility(t,player,b)-draftUtility(t,player,a))[0];
    const price=d.price+1, reserve=t.bank/Math.max(1,26-t.roster.length);
    if (mustBid(d) || price<=Math.max(1,reserve*.63+draftUtility(t,player,role)+2*d.rng())) bid(d,price,role);
    else pass(d);
  }
  function defaultLineup(team,useDraft=false) {
    let lineup;
    if (useDraft&&[...(team.slotLocks?.keys()??[])].some(i=>i<team.hitters)) {
      lineup=draftSlots(team).slice(0,9).map(({slot,entry})=>({pos:slot,id:entry?.player.id}));
    } else {
      const candidates=team.roster.filter(r=>r.role==='H').sort((a,b)=>hittingQuality(b.player)-hittingQuality(a.player));
      const {assignments}=matchSlots(POS.map(slot=>({slot})),candidates);
      lineup=POS.map((pos,i)=>({pos,id:assignments.get(i)}));
    }
    return lineup
      .sort((a,b)=>hittingQuality(team.roster.find(r=>r.player.id===b.id)?.player||{})-hittingQuality(team.roster.find(r=>r.player.id===a.id)?.player||{}));
  }
  function draftSlots(team) {
    const {slots,entries}=unassignedRoster(team);
    const {assignments}=matchSlots(slots,entries);
    const placed=new Map([...assignments].map(([i,id])=>[slots[i].index,id]));
    const byId=new Map(team.roster.map(r=>[r.player.id,r]));
    return teamSlots(team).map((slot,index)=>({slot,index,entry:byId.get(team.slotLocks?.get(index)??placed.get(index))||null}));
  }
  function moveDraftSlot(d,seat,playerId,target) {
    if (d.done||!d.teams[seat]||d.phase!=='nominate'&&!d.lot) return false;
    const team=d.teams[seat], slots=draftSlots(team);
    const from=slots.find(row=>row.entry?.player.id===playerId);
    const to=slots[target];
    if (!from||!to||from===to) return false;
    const canPlace=(entry,slot)=>entry.role===roleOf(slot)&&fits(entry.player,slot);
    if (!canPlace(from.entry,to.slot)||to.entry&&!canPlace(to.entry,from.slot)) {
      throw Error('球員須符合目標守位或先發／後援適性。');
    }
    const slotLocks=new Map(team.slotLocks);
    slotLocks.delete(from.index);
    slotLocks.set(to.index,playerId);
    if (to.entry) slotLocks.set(from.index,to.entry.player.id);
    const teams=d.teams.map((t,i)=>i===seat?{...t,slotLocks}:t);
    if (!rosterNeeds(teams,d.available)) throw Error('這樣調位會讓剩餘球員無法補齊名冊。');
    if (d.phase==='nominate') {
      if (!nominationChoices({...d,teams}).some(choice=>choice.roles.length)) throw Error('調位後本輪沒有可提名的球員，請改選其他位置。');
      team.slotLocks=slotLocks;
      return true;
    }
    const options=teams.map((_,i)=>roleOptions({...d,teams},i,d.lot));
    if (!options[d.turn].length||d.leader!=null&&!options[d.leader].includes(d.bidRole)) {
      throw Error('這樣調位會影響本籤出價，請等下一籤。');
    }
    team.slotLocks=slotLocks;
    d.options=options;
    return true;
  }
  function legalTrade(teams,lists) {
    if (lists.some(l=>!l.length||l.length>3)||lists[0].length!==lists[1].length) return false;
    return teams.every((t,i)=>{
      const a=t.roster.filter(r=>!lists[i].includes(r.player.id));
      const b=teams[1-i].roster.filter(r=>lists[1-i].includes(r.player.id));
      return matchSlots(teamSlots(t).map(slot=>({slot})),[...a,...b]).filled===26;
    });
  }
  function trade(teams,lists) {
    if (!legalTrade(teams,lists)) return false;
    const row=teams.map((t,i)=>t.roster.filter(r=>lists[i].includes(r.player.id)));
    teams.forEach((t,i)=>{
      t.roster=t.roster.filter(r=>!lists[i].includes(r.player.id)).concat(row[1-i]);
      if (!t.slotLocks?.size) return;
      const saved=t.slotLocks;
      t.slotLocks=new Map();
      for (const [index,id] of saved) {
        if (lists[i].includes(id)) continue;
        t.slotLocks.set(index,id);
        const {slots,entries}=unassignedRoster(t);
        if (matchSlots(slots,entries).filled!==entries.length) t.slotLocks.delete(index);
      }
    });
    return true;
  }
  const teamPlayers=(team,role)=>team.roster.filter(r=>r.role===role).map(r=>r.player);
  const bullpenRole=player=>player.rookie?null:player.pitcher.role??(player.pitcher.canConvert?'LRP':'SIRP');
  const bullpenGroups={win:'勝利組',setup:'布局投手',loss:'敗戰組'};
  const bullpenPlan=(set,player)=>set.bullpen?.[player.id]??{slot:player.pitcher.sp?'SP':'RP',ready:!player.pitcher.sp,group:'setup'};
  const canBeSecondStarter=player=>!!(player?.pitcher&&!player.rookie&&(player.pitcher.role==='LRP'||player.pitcher.canConvert));
  const carryover=(player,history,day)=>{
    const h=(history[player.id]||[]).filter(x=>x.day<day&&x.pc);
    const relief=h.filter(x=>x.pc<50), pcOn=d=>relief.filter(x=>x.day===d).reduce((s,x)=>s+x.pc,0), y=pcOn(day-1);
    let c=clamp((y-20)/80,0,.3);
    if (h.some(x=>x.day===day-1)&&h.some(x=>x.day===day-2)) c+=.05;
    for (const x of h) if (x.pc>=50) c+=({1:.15,2:.10,3:.10,4:.03})[day-x.day]??0;
    return clamp(c,0,.34);
  };
  // Where the cost of a long outing starts (limits.js): a starter's average start × 1.1, a reliever's second-highest
  // outing (2025–26, postseason included) × 1.1; scaled down on days his capacity is reduced. Too few outings → capacity × 1.1 / 1.4.
  function workloadLimit(player,history,day,usage) {
    const asStarter=usage==='starter'||usage==='bulk'&&player.pitcher.sp;
    const own=globalThis.MLB_LIMITS?.[asStarter?'sp':'rp']?.[player.id];
    const arg=usage==='starter'?true:usage==='relief'?false:usage;
    const today=capacity(player,history,day,arg), rested=capacity(player,{},day,arg);
    return own?own*today/Math.max(1,rested):today*(asStarter?1.1:1.4);
  }
  const reliefTarget=arm=>arm.usage==='opener'?3:({SIRP:3,MIRP:6})[arm.reliefRole]??null;
  // A relief outing costs by its share of the pitcher's own relief capacity (r): 15 of 20 pitches → 75% the next
  // day, 25 → about half, 35 → about a fifth. Third straight day −20, fourth −45: in 2023–26 a reliever's 3rd straight
  // day was 0.4% of relief outings and a 4th almost never happened (performance itself barely moved — managers only
  // used the ones who were fine — so the cost is availability).
  const reliefBase=player=>{const p=player.pitcher, stamina=globalThis.MLB_STAMINA?.[player.id];
    return p.rp?(stamina?Math.round(stamina*.79):p.rpCap):Math.min(p.spCap*.52,52);};
  const fresh = (player,history,day) => {
    const h=history[player.id]||[], base=Math.max(12,reliefBase(player));
    let streak=0; while (h.some(x=>x.pc&&x.day===day-1-streak)) streak++;
    return clamp(100-(streak>=3?45:streak===2?20:0)-sum(h.map(x=>{
      const gap=day-x.day;
      if (gap<1||gap>7) return 0;
      // Starts (and 50+ pitch outings by starting pitchers) run on a starter's clock: 27 points for getting ready and
      // going out there, plus 70 for a start as long as his usual one; he gets 26 points back a day. A full start leaves
      // him at ~10% the next day and ~95% after the usual four days' rest (2023–26: 0.4% of 95+ pitch starters pitched
      // again sooner, median 14 pitches).
      if (x.starter&&!x.reliefRole||player.pitcher.sp&&x.pc>=50)
        return Math.max(0,27+70*x.pc/Math.max(45,player.pitcher.spCap)-26*(gap-1));
      const r=x.pc/base;
      return (23.7*r+12.6*r*r)*.56**(gap-1);
    })),10,100);
  };
  function capacity(player,history,day,starter) {
    const p=player.pitcher;
    const fromRotation=Math.min(p.spCap*.52,52);
    const stamina=globalThis.MLB_STAMINA?.[player.id], relief=p.rp?(stamina?Math.round(stamina*.79):p.rpCap):fromRotation;
    const asStarter=starter===true||starter==='bulk'&&p.sp;
    const raw=asStarter?(p.sp?p.spCap:Math.max(18,p.rpCap*1.03))
      :starter==='opener'?Math.min(relief,24)
      :starter==='bulk'&&p.canConvert?Math.max(relief,fromRotation):relief;
    return Math.round(raw*(.26+.74*fresh(player,history,day)/100));
  }
  const FORMAT={
    single:{days:[0],home:[0],win:1},
    bo3:{days:[0,1,2],home:[0,0,0],win:2},
    bo5:{days:[0,1,3,4,6],home:[0,0,1,1,0],win:3},
    bo7:{days:[0,1,3,4,5,7,8],home:[0,0,1,1,1,0,0],win:4},
  };
  const gameSchedule = (format,highSeed) => ({
    days:[...FORMAT[format].days], home:FORMAT[format].home.map(i=>i===0?highSeed:1-highSeed), win:FORMAT[format].win,
  });
  function postponeGame(schedule,index) {
    const days=[...schedule.days];
    days[index]++;
    // Move the affected games in order. An unused off-day absorbs the delay.
    for (let i=index+1;i<days.length&&days[i]<=days[i-1];i++) days[i]=days[i-1]+1;
    return {...schedule,days};
  }
  const parkRoofClosed=(park,closed)=>park.roof==='Dome'||(park.roof!=='Open'&&!!closed);
  const rollRain=(park,rng=Math.random)=>park.roof!=='Dome'&&rng()<(park.rainChance??0);
  const isRainout=(park,closed,raining)=>raining&&!parkRoofClosed(park,closed);
  function recommendStarter(team,history,day,rotationIds) {
    const pitchers=teamPlayers(team,'P');
    const rotation=pitchers.filter(p=>rotationIds?rotationIds.has(p.id):p.pitcher.sp);
    return (rotation.length?rotation:pitchers).sort((a,b)=>
      pitchingQuality(b)-pitchingQuality(a)+(capacity(b,history,day,true)-capacity(a,history,day,true))*.44)[0].id;
  }
  function startGame(teams,sets,day,home,park,history,rng=Math.random) {
    const game={teams,sets,day,home,park,history,rng,inning:1,field:home,outs:0,bases:[null,null,null],
      scores:[0,0],hits:[0,0],errors:[0,0],box:[[],[]],state:[],log:[],plays:[],done:false,newHalf:false,
      alignment:[false,false],advantage:0};
    teams.forEach((team,i)=>{
      const lineup=sets[i].lineup.map(x=>({...x}));
      const map=new Map(team.roster.map(r=>[r.player.id,r.player]));
      const arms=teamPlayers(team,'P');
      const p=arms.find(x=>x.id===sets[i].sp)||map.get(recommendStarter(team,history,day));
      const second=arms.find(x=>x.id===sets[i].bulk&&x.id!==p.id);
      const bulk=canBeSecondStarter(second)?second.id:null;
      const st={lineup,bi:0,map,usedH:new Set(lineup.map(x=>x.id)), usedP:new Set(), stints:[],bat:new Map(),arm:null,bulk};
      game.state.push(st);
      newPitcher(game,i,p,bulk?'opener':'starter');
    });
    game.box[1-home][0]=0;
    game.log.push('第 1 局上半開打');
    journal?.start(game);
    return game;
  }
  function newPitcher(g,i,p,usage) {
    const st=g.state[i];
    const starter=usage==='starter'||usage==='opener';
    const reliefRole=usage==='starter'||p.rookie?null:usage==='opener'?'SIRP':usage==='bulk'?'LRP':bullpenRole(p);
    const row={id:p.id,player:p,pc:0,bf:0,outs:0,runs:0,h:0,k:0,bb:0,canLeave:false,starter,
      entryLead:g.scores[i]-g.scores[1-i],entryBases:i===g.field?g.bases.filter(Boolean).length:0,entryCharge:g.runCharges?.length??0,
      usage,reliefRole,cap:capacity(p,g.history,g.day,usage==='starter'?true:usage),fresh:fresh(p,g.history,g.day),carry:carryover(p,g.history,g.day),limit:workloadLimit(p,g.history,g.day,usage)};
    st.arm=row;st.stints.push(row);st.usedP.add(p.id);
    if (g.runCharges&&i===g.field) journal.startEarnedTrack(g,row);
  }
  const offense=g=>1-g.field;
  const currentH=g=>{
    const s=g.state[offense(g)];
    return s.map.get(s.lineup[s.bi].id);
  };
  const fielders=(g,i)=>g.state[i].lineup.map(x=>({...x,player:g.state[i].map.get(x.id)}));
  const bench=(g,i)=>teamPlayers(g.teams[i],'H').filter(p=>!g.state[i].usedH.has(p.id));
  const pen=(g,i)=>teamPlayers(g.teams[i],'P').filter(p=>
    !g.state[i].usedP.has(p.id)&&(!g.sets[i].bullpen||p.id===g.state[i].bulk||bullpenPlan(g.sets[i],p).ready));
  const canPitchChange=(g,i)=>!g.done&&i===g.field&&(g.state[i].arm.canLeave||g.state[i].arm.bf>=3);
  function changePitcher(g,id) {
    const i=g.field;
    const st=g.state[i];
    const p=pen(g,i).find(x=>x.id===id);
    if (!p||!canPitchChange(g,i)) return false;
    const second=st.bulk===id;
    newPitcher(g,i,p,second?'bulk':'relief');
    st.bulk=null;
    g.log.push(g.teams[i].name+(second?' 二先發接手 ':' 換投 ')+p.name);
    return true;
  }
  function swapPositions(g,i,a,b) {
    if (g.done||i!==g.field) return false;
    const lineup=g.state[i].lineup, x=lineup.find(v=>v.pos===a), y=lineup.find(v=>v.pos===b);
    if (!x||!y||a===b) return false;
    [x.pos,y.pos]=[y.pos,x.pos];
    g.log.push(g.teams[i].name+' 調整 '+a+' 與 '+b+' 的守位');
    return true;
  }
  function changeBatter(g,id,kind='PH',target) {
    const i=kind==='DEF'?g.field:offense(g);
    const st=g.state[i], p=bench(g,i).find(x=>x.id===id);
    if (!p||g.done) return false;
    const runner=kind==='PR'?g.bases[target]:null;
    const slot=kind==='PR'?st.lineup.find(x=>x.id===runner?.id):
      kind==='DEF'?st.lineup.find(x=>x.pos===target):st.lineup[st.bi];
    if (!slot) return false;
    if (kind==='PR') runner.id=id;
    g.log.push(p.name+' '+({PH:'代打',PR:'代跑',DEF:'上場守備'}[kind])+'，換下 '+st.map.get(slot.id).name);
    slot.id=id;st.usedH.add(id);
    return true;
  }
  function fieldAt(g,pos) {
    const s=g.state[g.field], row=s.lineup.find(x=>x.pos===pos);
    return row && s.map.get(row.id);
  }
  const fieldRating=(g,pos)=>{
    const p=fieldAt(g,pos);
    return p?.hitter?.pos[pos]?.rating??-.85;
  };
  function boxBat(s,id) {
    if (!s.bat.has(id)) s.bat.set(id,{id,pa:0,h:0,hr:0,bb:0,k:0,r:0,rbi:0});
    return s.bat.get(id);
  }
  function score(g,r,credit) {
    const i=offense(g), s=g.state[i];
    g.scores[i]++;g.box[i][g.inning-1]++;
    boxBat(s,r.id).r++;
    if (credit) credit.rbi++;
    r.pitcher.runs++;
    if (g.runCharges) journal.noteRun(g,i,r);
  }
  function nextHalf(g) {
    const home=g.home,away=1-home;
    g.newHalf=true;
    g.state[g.field].arm.canLeave=true;
    if (g.field===home && g.inning>=9 && g.scores[home]>g.scores[away] ||
        g.field===away && g.inning>=9 && g.scores[home]!==g.scores[away]) {g.done=true;return;}
    if (g.field===away) g.inning++;
    g.field=1-g.field;g.outs=0;g.bases=[null,null,null];g.alignment[g.field]=false;
    const i=offense(g), s=g.state[i];
    g.box[i][g.inning-1]=0;
    g.log.push('第 '+g.inning+' 局'+(g.field===home?'上':'下')+'半');
    const plan=g.state[g.field].bulk;
    if (g.inning===2&&plan) changePitcher(g,plan);
    if (g.inning>=10) g.bases[1]={id:s.lineup[(s.bi+8)%9].id,pitcher:g.state[g.field].arm,automatic:true};
    if (g.runCharges) journal.resetEarnedTracks(g);
  }
  // Baserunning tuned to 2026 MLB: runs, stolen-base attempts and success, sacrifice flies, double plays and
  // Statcast's extra-base-taken rate (scripts/validate.mjs, section 4).
  const RUN={
    single1st:.24, single2nd:.53, double1st:.37, thrown:.03,             // extra base on hits, before speed / arm / outs
    dp:.45, fcMiddle:.42, fcFirst:.22,                                    // ground balls with a runner on first
    third:{left:.56,right:.68,drawnIn:.15}, second:{left:.32,right:.72},  // non-forced runners on a ground-ball out
    tag3:200, tag2:300, tag2LF:325, tag1:365,                             // fly-ball depth (ft) where half the runners go
    steal2:7.6, steal3:2.4, stealPrior:.0129,                             // steal attempts per Statcast opportunity, scaled
    loose:.023, pickoff:.0062,                                            // wild pitch / passed ball / balk, pickoff (per PA with runners)
  };
  // extra base on hits: logistic weights for [intercept, speed−27, extra-base skill, fielder runs, LF line <−30°, LF −30…−15°,
  // left-centre −15…0°, right-centre 15…30°, RF line ≥30° (base: centre-right 0…15°), distance <120 / 180–230 / 230–280 / 280+ ft
  // (base 120–180), ground ball, fly ball (base: liner), (EV−90)/10, one out, two outs]
  const ADVANCE={
    single2nd:[0.214,0.221,1.746,0.049,-0.796,-0.944,-0.038,-0.456,-0.342,0.1,0.146,-0.306,0.023,-0.547,0.206,0.376,0.532,1.85],
    single1st:[-0.689,0.236,3.619,0.038,-1.643,-1.483,-0.613,-0.206,0.314,0.407,-0.036,-0.189,1.311,-0.403,0.433,0.078,0.076,0.62],
    double1st:[-0.93,0.427,0.833,-0.004,-0.68,-0.267,0.058,-0.309,-1.015,0.717,0.147,0.114,0.358,-0.507,-0.171,0.148,0.21,1.05],
  };
  function forceAdvance(g,runner,bat) {
    const [a,b,c]=g.bases;
    if (a&&b&&c) score(g,c,bat);
    g.bases=[runner,a||b,a&&b?b:c];
  }
  function hit(g,bases,runner,bat,dir,ball) {
    const s=g.state[offense(g)], right=dir===2, left=dir===0;
    const f=fieldAt(g,left?'LF':right?'RF':'CF'), arm=f?.hitter?.arm||0;
    const current=g.bases.slice();
    const result=[null,null,null];
    for (let i=2;i>=0;i--) {
      const r=current[i];
      if (!r) continue;
      let to=i+bases;
      if (to<3 && to>=1&&!result[to+1]) {
        const h=s.map.get(r.id).hitter;
        const speed=(h.overrides?.speed??h.speed)??27;
        const extra=clamp(h.overrides?.extra??h.xb/(h.xbo+24),-.13,.13);
        const aggressiveness=g.sets[offense(g)].run||0;
        const caught=clamp(RUN.thrown-.008*(speed-27)-extra*.15+arm*.003+.015*aggressiveness,.012,.12);
        // P(takes the extra base safely): logistic models fitted on 2023–26 Statcast singles / doubles (41,793 runners),
        // by runner speed and extra-base skill, the fielder, the ball's direction, depth, type and exit velocity, and outs.
        // Leave-one-season-out log loss vs the old fixed rates: .558 vs .629 (2nd→home on a single), .548 vs .596
        // (1st→3rd), .588 vs .619 (1st→home on a double). The draw is for the attempt, so the out rate stays as before.
        const w=ADVANCE[bases===2?'double1st':i===1?'single2nd':'single1st'];
        const field=ball?.spray??(left?-30:right?30:0), d=ball?.range??150, la=ball?.angle??10, ev=ball?.ev??90;
        const x=[1,speed-27,extra,arm,field<-30,field>=-30&&field<-15,field>=-15&&field<0,field>=15&&field<30,field>=30,
          d<120,d>=180&&d<230,d>=230&&d<280,d>=280,la<10,la>=25,(ev-90)/10,g.outs===1,g.outs===2];
        let z=.2*aggressiveness; for (let k=0;k<x.length;k++) z+=w[k]*x[k];
        const chance=clamp(1/(1+Math.exp(-z))/(1-caught),.02,.97);
        if (g.rng()<chance) {
          if (g.rng()<caught) {
            g.outs++;g.state[g.field].arm.outs++;
            g.log.push(s.map.get(r.id).name+' 搶壘遭傳殺');
            if (g.outs>=3) break;
            continue;
          }
          to++;
        }
      }
      if (to>=3) score(g,r,bat);
      else result[to]=r;
    }
    if (bases===4) score(g,runner,bat);
    else result[bases-1]=runner;
    g.bases=result;
  }
  // How often a runner is waved on, relative to the league (1 = league rate): his 2026 attempts per opportunity.
  const greenLight=h=>clamp((h.attempts+40*RUN.stealPrior)/((h.sbo||0)+40)/RUN.stealPrior,0,3);
  // Steal success in log-odds. Real attempts are chosen (a good jump, a slow delivery, a running count): MLB 2025–26
  // stole 2nd 78% and 3rd 86% of the time, but 3rd was tried on only 0.4% of chances. The AI's attempts follow real
  // attempt rates (selected); a manager's button is not: it costs 0.2 (2nd) / 0.7 (3rd), plus up to 0.8 more for a
  // runner who seldom runs. Pitcher: his 2023–26 SB% allowed, shrunk (MLB_HOLD). Catcher: throwing runs per throw.
  function stealChance(g,from,selected=false) {
    const r=g.bases[from], h=g.state[offense(g)].map.get(r.id).hitter, catcher=fieldAt(g,'C')?.hitter, arm=g.state[g.field].arm.player;
    const ability=clamp(h.overrides?.steal??h.sb/(h.attempts+14),-.2,.2), speed=(h.overrides?.speed??h.speed)??27;
    let x=(from===0?1.02:1.45)+.185*(speed-27)+2.9*ability-2.3*clamp(catcher?.throw||0,-.15,.15)
      -(arm.pitcher.hand==='L'?.18:0)+(globalThis.MLB_HOLD?.[arm.id]??0)/100;
    if (!selected) x-=(from===0?.2:.7)+.8*(1-Math.min(1,greenLight(h)));
    return clamp(1/(1+Math.exp(-x)),.05,.97);
  }
  function steal(g,from,selected=false) {
    if (g.done||from<0||from>1||!g.bases[from]||g.bases[from+1]) return false;
    g.newHalf=false;
    const r=g.bases[from], p=g.state[offense(g)].map.get(r.id);
    const chance=stealChance(g,from,selected);
    const scoring=g.runCharges&&journal.scoringSnapshot(g);
    g.bases[from]=null;
    g.state[g.field].arm.canLeave=false;
    if (g.rng()<chance) {
      g.bases[from+1]=r;
      g.log.push(p.name+' 盜上'+(from===0?'二':'三')+'壘');
    } else {
      g.outs++;g.state[g.field].arm.outs++;
      g.log.push(p.name+' 盜'+(from===0?'二':'三')+'壘失敗');
    }
    if (scoring) journal.noteScoringPlay(g,scoring);
    if (g.outs>=3) nextHalf(g);
    if (g.winTimeline) journal?.noteSituation(g);
    return true;
  }
  function compete(a,b,base,logOddsShift=0) {
    const odds=x=>clamp(x,.0007,.94)/(1-clamp(x,.0007,.94));
    const d=odds(a)*odds(b)/odds(base)*Math.exp(logOddsShift);
    return d/(1+d);
  }
  function adjustedRates(player,profile,role) {
    const rates=[...profile.rates], o=player.overrides;
    if (!o) return rates;
    const side=profile===player.data.L?'L':'R';
    const k=role==='sp'?o.spK:role==='rp'?o.rpK:o.k;
    const bb=role==='sp'?o.spBB:role==='rp'?o.rpBB:o.bb;
    const splitK=o['k'+side], splitBB=o['bb'+side];
    if (k!=null) rates[0]=k;
    if (bb!=null) rates[1]=bb;
    if (splitK!=null) rates[0]=splitK;
    if (splitBB!=null) rates[1]=splitBB;
    return rates;
  }
  const normal=rng=>Math.sqrt(-2*Math.log(Math.max(1e-9,rng())))*Math.cos(2*Math.PI*rng());
  // ---- Statcast-driven batted balls (batted.js). Trajectory first, then flight, then the fielders. ----
  let BB=null;
  function battedTables() {
    const B=globalThis.MLB_BATTED;
    if (!B) return null;
    if (BB&&BB.src===B) return BB;
    const G=B.grid, nCE=G.cev.length-1, nCL=G.cla.length-1, nFL=(G.fla[1]-G.fla[0])/2;
    const norm=a=>{const s=sum(a);return a.map(x=>x/s);};
    const league=norm(B.league.coarse);
    const fineByCoarse=Array.from({length:nCE*nCL},()=>[]);
    B.league.fine.forEach((n,f)=>{
      if (!n) return;
      const ev=G.fev[0]+Math.floor(f/nFL)+.5, la=G.fla[0]+2*(f%nFL)+1;
      fineByCoarse[binOf(G.cev,ev)*nCL+binOf(G.cla,la)].push([f,n]);
    });
    const idOf=new WeakMap();
    for (const player of globalThis.MLB_DATA?.players||[]) {
      if (player.hitter) idOf.set(player.hitter,player.id);
      if (player.pitcher) idOf.set(player.pitcher,player.id);
    }
    BB={src:B,G,nCE,nCL,nFL,league,fineByCoarse,spray:B.league.spray.map(norm),rel:B.league.rel,idOf,
      hitters:new Map(),pitchers:new Map(),mix:new Map()};
    return BB;
  }
  function binOf(edges,x) {let i=0;while (i<edges.length-2&&x>=edges[i+1]) i++;return i;}
  const regress=(counts,prior,k)=>{const n=sum(counts);return prior.map((p,i)=>(counts[i]+k*p)/(n+k));};
  // EV × LA distributions are shrunk in two parts: the launch-angle profile (ground-ball / fly-ball tendency)
  // and exit velocity within each launch angle, each with its own strength (cross-season validation in build-batted).
  function regressShape(T,counts,prior,kLA,kEV) {
    const nCL=T.nCL, nCE=T.nCE, m=new Array(nCL).fill(0), pm=new Array(nCL).fill(0);
    let n=0;
    for (let i=0;i<nCE;i++) for (let j=0;j<nCL;j++) {m[j]+=counts[i*nCL+j];pm[j]+=prior[i*nCL+j];n+=counts[i*nCL+j];}
    const total=sum(pm), out=new Array(nCE*nCL).fill(0);
    for (let j=0;j<nCL;j++) {
      if (!pm[j]) continue;
      const la=(m[j]+kLA*pm[j]/total)/(n+kLA);
      // the EV pseudo-count is spread over launch-angle bins in proportion to the prior, so kEV is per player, not per bin
      for (let i=0;i<nCE;i++) out[i*nCL+j]=la*(counts[i*nCL+j]+kEV*prior[i*nCL+j]/total)/(m[j]+kEV*pm[j]/total);
    }
    return out;
  }
  // A hitter's prior is the batted-ball distribution of hitters with his bat speed (interpolated between bins).
  function batSpeedPrior(T,id) {
    const S=T.src.batSpeed, speed=S?.hitters?.[id];
    if (speed==null) return null;
    const c=S.centers;
    if (speed<=c[0]) return S.dists[0];
    if (speed>=c.at(-1)) return S.dists.at(-1);
    let i=0;while (speed>c[i+1]) i++;
    const f=(speed-c[i])/(c[i+1]-c[i]);
    return S.dists[i].map((x,k)=>x*(1-f)+S.dists[i+1][k]*f);
  }
  function hitterProfile(T,id) {
    if (T.hitters.has(id)) return T.hitters.get(id);
    const raw=T.src.hitters[id], P=T.src.prior, base=batSpeedPrior(T,id)||T.league;
    let out=null;
    if (!raw&&base!==T.league) out={L:{dist:base,spray:T.spray},R:{dist:base,spray:T.spray}};
    if (raw) {
      const L=raw.L.c.split(',').map(Number), R=raw.R.c.split(',').map(Number);
      const all=regressShape(T,L.map((x,i)=>x+R[i]),base,P.hitterLA??P.hitter,P.hitterEV??P.hitter);
      const sprayAll=[0,1].map(g=>regress([0,1,2].map(k=>raw.L.s[g*3+k]+raw.R.s[g*3+k]),T.spray[g],P.spray));
      out=Object.fromEntries([['L',L],['R',R]].map(([side,c])=>[side,{dist:regressShape(T,c,all,P.hitterSide,P.hitterSide),
        spray:[0,1].map(g=>regress([0,1,2].map(k=>raw[side].s[g*3+k]),sprayAll[g],P.spray/2))}]));
    }
    T.hitters.set(id,out);
    return out;
  }
  // A pitcher's prior: the league distribution tilted to the ground-ball rate his pitches' movement predicts (stuff).
  function stuffPrior(T,id) {
    const gb=T.src.stuffGB?.[id];
    if (gb==null) return null;
    const nCL=T.nCL, ground=j=>(Math.max(-80,T.G.cla[j])+Math.min(85,T.G.cla[j+1]))/2<10;
    let g0=0;T.league.forEach((p,i)=>{if (ground(i%nCL)) g0+=p;});
    const t=clamp(g0+gb-T.src.stuffLeagueGB,.15,.8), f=t/(1-t)*(1-g0)/g0;
    const tilted=T.league.map((p,i)=>ground(i%nCL)?p*f:p), total=sum(tilted);
    return tilted.map(p=>p/total);
  }
  function pitcherProfile(T,id) {
    if (T.pitchers.has(id)) return T.pitchers.get(id);
    const raw=T.src.pitchers[id], P=T.src.prior, stuff=stuffPrior(T,id), base=stuff||T.league;
    let out=stuff&&!raw?{L:stuff,R:stuff}:null;
    if (raw) {
      const L=raw.L.split(',').map(Number), R=raw.R.split(',').map(Number);
      const all=regressShape(T,L.map((x,i)=>x+R[i]),base,stuff?P.pitcherLAStuff??P.pitcherLA:P.pitcherLA??P.pitcher,P.pitcherEV??P.pitcher);
      out={L:regressShape(T,L,all,P.pitcherSide,P.pitcherSide),R:regressShape(T,R,all,P.pitcherSide,P.pitcherSide)};
    }
    T.pitchers.set(id,out);
    return out;
  }
  function matchupDistribution(T,hid,pid,hand,stand) {
    const key=hid+'|'+pid+'|'+hand+stand;
    if (T.mix.has(key)) return T.mix.get(key);
    const hit=hitterProfile(T,hid)?.[hand]?.dist||T.league;
    const arm=pitcherProfile(T,pid)?.[stand]||T.league;
    const w=T.src.prior.pitcherWeight;
    const raw=hit.map((x,i)=>x*(arm[i]/T.league[i])**w), total=sum(raw);
    let run=0;
    const cumulative=raw.map(x=>run+=x/total);
    if (T.mix.size>4000) T.mix.clear();
    T.mix.set(key,cumulative);
    return cumulative;
  }
  function drawFrom(cumulative,u) {
    let lo=0,hi=cumulative.length-1;
    while (lo<hi) {const m=(lo+hi)>>1; if (cumulative[m]<u) lo=m+1; else hi=m;}
    return lo;
  }
  function centreIndex(edges,x) {
    const n=edges.length-1, c=i=>i===0?edges[1]-1.5:i===n-1?edges[i]+1.5:(edges[i]+edges[i+1])/2;
    const v=clamp(x,c(0),c(n-1));
    let i=0;while (i<n-2&&v>c(i+1)) i++;
    return [i,(v-c(i))/(c(i+1)-c(i))];
  }
  function meanDistance(T,ev,la,group) {
    const G=T.G, nLA=G.la.length-1, [i,a]=centreIndex(G.ev,ev), [j,b]=centreIndex(G.la,la);
    const at=(p,q)=>T.src.distMean[(p*nLA+q)*3+group];
    return (1-a)*(1-b)*at(i,j)+a*(1-b)*at(i+1,j)+(1-a)*b*at(i,j+1)+a*b*at(i+1,j+1);
  }
  function homeRunLine(T,park,field) {
    const row=T.src.parks[park.id]?.hr;
    if (!row) {
      const t=(clamp(field,-45,45)+45)/22.5, i=Math.min(3,Math.floor(t)), f=t-i;
      return park.fence[i]*(1-f)+park.fence[i+1]*f+(park.wall[i]*(1-f)+park.wall[i+1]*f)*1.15;
    }
    const x=clamp((field+40)/10,0,row.length-1), i=Math.min(row.length-2,Math.floor(x)), f=x-i;
    return row[i]*(1-f)+row[i+1]*f;
  }
  const sigmoid=x=>1/(1+Math.exp(-x));
  const logit=p=>Math.log(clamp(p,1e-4,1-1e-4)/(1-clamp(p,1e-4,1-1e-4)));
  // walls.js: ball flight against each park's fence line and wall height (scripts/build-walls.mjs)
  const knotAt=(knots,a)=>{if (a<=knots[0][0]) return knots[0][1];for (let i=1;i<knots.length;i++) if (a<=knots[i][0]) {const [x0,y0]=knots[i-1],[x1,y1]=knots[i];return x1===x0?y1:y0+(y1-y0)*(a-x0)/(x1-x0);}return knots[knots.length-1][1];};
  function wallGeometry(W,park,field) {
    const a=clamp(field,-45,45), own=park.id==null?W.neutral:W.parks[park.id], row=own?.fence;
    // fence knots: 19 every 5° from the left-field line (fitted to Savant's park-by-park verdicts) or 9 every 10° from -40°
    if (row?.length===19||row?.length===9) {const n=row.length,x=n===19?(a+45)/5:clamp((a+40)/10,0,8),i=Math.min(n-2,Math.floor(x)),f=x-i;return {fence:row[i]*(1-f)+row[i+1]*f,wall:knotAt(own.wall,a)};}
    const t=(a+45)/22.5,i=Math.min(3,Math.floor(t)),f=t-i;
    return {fence:park.fence[i]*(1-f)+park.fence[i+1]*f,wall:park.wall[i]*(1-f)+park.wall[i+1]*f};
  }
  // share of its carry at which a ball comes down through height h
  function descentShare(W,ev,la,h) {
    const Q=W.gaps, at=(arr,x)=>{const v=clamp(x,arr[0],arr[arr.length-1]),i=Math.min(arr.length-2,Math.floor((v-arr[0])/(arr[1]-arr[0])));return [i,(v-arr[i])/(arr[i+1]-arr[i])];};
    const [i,a]=at(Q.EV,ev),[j,b]=at(Q.LA,la),[k,c]=at(Q.H,h),nL=Q.LA.length,nH=Q.H.length;
    let s=0;
    for (const [p,wp] of [[i,1-a],[i+1,a]]) for (const [q,wq] of [[j,1-b],[j+1,b]]) for (const [r,wr] of [[k,1-c],[k+1,c]]) s+=wp*wq*wr*Q.share[(p*nL+q)*nH+r];
    return Math.max(.6,s/1e4);
  }
  function sprayAngle(T,ev,la,stand,hid,hand,parkData,rng) {
    const B=T.src, G=T.G, group=la<10?0:1;
    const own=hitterProfile(T,hid)?.[hand]?.spray?.[group]||T.spray[group];
    const approach=parkData?.spray?.[stand]?.[group];
    const model=globalThis.MLB_SPRAY;
    const shape=model?.shapes[model.contexts[binOf(model.ev,ev)*(model.la.length-1)+binOf(model.la,la)]];
    const cell=binOf(G.ev,ev)*(G.la.length-1)+binOf(G.la,la);
    const zones=[0,1,2].map(k=>(shape?.[k]??B.league.sectorByCell[cell*3+k])*own[k]/T.spray[group][k]*(approach?.[k]??1));
    const u=rng()*sum(zones), sector=u<zones[0]?0:u<zones[0]+zones[1]?1:2;
    if (shape) {
      const category=la<0?0:la<10?1:la<25?2:3;
      const bias=model.hitters[hid]?.[(stand==='L'?4:0)+category];
      const start=sector*6;
      const weights=shape.slice(3+start,9+start).map((value,i)=>value*(bias?.[start+i]??10000));
      return -45+(start+weight(weights,rng)+rng())*5;
    }

    const bands=B.league.evBands;
    const histogram=B.league.relShape[(la<10?0:la<25?1:2)*(bands.length+1)+bands.filter(x=>ev>=x).length];
    const bins=histogram.map((n,b)=>[b,n]).filter(([b])=>{
      const center=-49+2*b;
      return sector===0?center<-15:sector===2?center>15:center>=-15&&center<=15;
    });
    const b=bins[weight(bins.map(([,n])=>n),rng)][0];
    return clamp(-50+2*b+2*rng(),-45,45);
  }
  function battedTrajectory(T,distribution,h,p,hp,pp,fatigueEV,offensePlan,defPlan,rng) {
    const G=T.G, cell=drawFrom(distribution,rng());
    const fine=T.fineByCoarse[cell];
    let ev,la;
    if (fine.length) {
      let pick=rng()*sum(fine.map(x=>x[1])), f=fine[fine.length-1][0];
      for (const [k,n] of fine) if ((pick-=n)<0) {f=k;break;}
      ev=G.fev[0]+Math.floor(f/T.nFL)+rng(); la=G.fla[0]+2*(f%T.nFL)+2*rng();
    } else {
      const i=Math.floor(cell/T.nCL), j=cell%T.nCL;
      ev=G.cev[i]+(Math.min(G.cev[i+1],125)-G.cev[i])*rng(); la=Math.max(-80,G.cla[j])+(Math.min(G.cla[j+1],85)-Math.max(-80,G.cla[j]))*rng();
    }
    const tilt=(o,prof)=>(o?.gb!=null?-(o.gb-prof.shape[0])*68:0)+(o?.fb!=null?(o.fb-prof.shape[2])*68:0);
    la+=tilt(h.overrides,hp)+tilt(p.overrides,pp)+(offensePlan==='power'?3:0)-(defPlan==='ground'?3:0);
    ev+=(h.overrides?.power||0)+(offensePlan==='power'?.5:0)+fatigueEV;
    return {ev,la};
  }
  function battedContact(g,T,h,p,hp,pp,fatigueEV) {
    const B=T.src, G=T.G, rng=g.rng, park=g.park, stand=battingSide(h,p);
    const hid=T.idOf.get(h), pid=T.idOf.get(p), parkData=B.parks[park.id];
    const offensePlan=g.sets[offense(g)].bat||'balanced', defPlan=g.sets[g.field].pitch||'balanced';
    const distribution=matchupDistribution(T,hid,pid,p.hand,stand);
    const {ev,la}=battedTrajectory(T,distribution,h,p,hp,pp,fatigueEV,offensePlan,defPlan,rng);
    // 2. horizontal angle: league by EV and LA, with a regressed batter profile within each zone.
    const rel=sprayAngle(T,ev,la,stand,hid,p.hand,parkData,rng), field=stand==='L'?-rel:rel;
    const dir=field<-15?0:field>15?2:1, type=la<10?0:la<25?1:la<50?2:3;
    // 3. flight: carry distance, park carry and wind, then the wall
    const sprayGroup=rel<-15?0:rel>15?2:1, spread=B.distSpread[(binOf(G.ev,ev)*(G.la.length-1)+binOf(G.la,la))*3+sprayGroup];
    const expected=meanDistance(T,ev,la,sprayGroup);
    let push=0;
    let range=expected+normal(rng)*Math.sqrt(Math.max(0,spread*spread-B.coef.carryVar));
    if (la>=10) {
      const roof=parkRoofClosed(park,g.sets[g.home]?.roof);
      const carry=(parkData?.carry ?? park.distance ?? clamp((park.elevation||0)*.0033,0,19))+(parkData?.carrySlope??0)*(expected-(B.coef.carryPivot??330));
      const wind=roof?0:(park.wind?.[dir]||0)-(park.distance==null?0:sum(park.wind||[0,0,0])/3)+(g.sets[g.home]?.wind||0);
      push=carry+wind*3*clamp(expected/400,0,1.1);
      range+=push;
    }
    range=Math.max(5,range);
    const W=globalThis.MLB_WALLS;
    if (la>=12&&W) {
      // the expected carry decides the home run; the drawn distance only has to agree with it on screen.
      // The ball clears when it carries past fence ÷ (share of its flight at which it falls through the wall's height)
      const geo=wallGeometry(W,park,field), line=geo.fence/descentShare(W,ev,la,W.kappa*geo.wall);
      const base=W.base[(binOf(G.ev,ev)*(G.la.length-1)+binOf(G.la,la))*(G.spray.length-1)+binOf(G.spray,rel)]/1000;
      if (rng()<sigmoid(base+W.slope[sprayGroup]*(W.L0-line+push))) return {bases:4,dir,ev,angle:la,range:Math.max(range,line+4+8*rng()),spray:field,type};
      // stayed in: a ball that reaches the fence above an outfielder's reach plays off the wall
      const reach=W.offWall.catchH;
      if (la<=50&&geo.wall>reach&&range>=geo.fence/descentShare(W,ev,la,W.kappa*reach)) {
        const mix=W.offWall.mix, x=rng()*(mix[0]+mix[1]+mix[2]+mix[3]), pos=field<-15?'LF':field>15?'RF':'CF';
        const bases=x<mix[0]?0:x<mix[0]+mix[1]?1:x<mix[0]+mix[1]+mix[2]?2:3;
        return {bases,dir,ev,angle:la,range:geo.fence,spray:field,type,pos,offWall:true};
      }
      if (range>line-3) range=line-3-12*rng();
    } else if (la>=12) {
      // the expected carry decides the home run; the drawn distance only has to agree with it on screen
      // league P(HR | EV, LA, spray), shifted by this park's wall line against the league's plus carry and wind
      const x=clamp((field+40)/10,0,B.leagueLine.length-1), i=Math.min(B.leagueLine.length-2,Math.floor(x));
      const leagueLine=B.leagueLine[i]*(1-(x-i))+B.leagueLine[i+1]*(x-i), line=parkData?homeRunLine(T,park,field):leagueLine;
      const p0=B.hrTable[(binOf(G.ev,ev)*(G.la.length-1)+binOf(G.la,la))*(G.spray.length-1)+binOf(G.spray,rel)]/1e4;
      const [a0,b0]=B.coef.parkSlope[sprayGroup];
      if (rng()<sigmoid(logit(p0)+a0+b0*(leagueLine-line+push))) return {bases:4,dir,ev,angle:la,range:Math.max(range,line+4+8*rng()),spray:field,type};
      if (range>line-3) range=line-3-12*rng();
    }
    // 4. fielders: league hit odds for this EV/LA/spray, then park, defender, runner speed, alignment
    const at=((binOf(G.ev,ev)*(G.la.length-1)+binOf(G.la,la))*(G.spray.length-1)+binOf(G.spray,rel))*3;
    let [p1,p2,p3]=[B.outcome[at]/1e4,B.outcome[at+1]/1e4,B.outcome[at+2]/1e4];
    const factor=W?.parks?.[park.id]?.hits??parkData?.hits;
    if (factor) {p1*=la<10?factor[0]:factor[1];p2*=factor[2];p3*=factor[3];}
    const outfield=la>=10&&la<50&&range>=170;
    const pos=la<10||!outfield?(field<-28?'3B':field<-2?'SS':field<22?'2B':'1B'):field<-15?'LF':field>15?'RF':'CF';
    const rating=fieldRating(g,pos), speed=(h.overrides?.speed??h.speed)??B.coef.speedCentreGB;
    const hits=p1+p2+p3;
    const k=B.coef, I=k.intercept;
    const odds=logit(hits)-(outfield?k.defOF*(rating-k.defCentreOF):k.defIF*(rating-k.defCentreIF))
      +(la<10?I.gb+k.speedGB*(speed-k.speedCentreGB):0)
      +(la<10&&g.alignment[g.field]?.35:0);
    const scale=sigmoid(odds)/Math.max(1e-6,hits);
    if (p2+p3>0) {
      const extra=p2+p3, share=sigmoid(logit(p3/extra)+I.triple+k.speed3B*(speed-k.speedCentre3B));
      p2=extra*(1-share);p3=extra*share;
    }
    p1*=scale;p2*=scale;p3*=scale;
    const x=rng();
    if (x<p1+p2+p3) return {bases:x<p1?1:x<p1+p2?2:3,dir,ev,angle:la,range,spray:field,type,pos};
    return {bases:0,type,dir,pos,ev,angle:la,range,spray:field,error:rng()<(type===0?clamp(.023-rating*.012,.006,.06):type===3?.003:.005)};
  }
  function contact(g,h,p,hp,pp,fatigueEV=0) {
    const tables=battedTables();
    if (tables) return battedContact(g,tables,h,p,hp,pp,fatigueEV);
    const offensePlan=g.sets[offense(g)].bat||'balanced', defPlan=g.sets[g.field].pitch||'balanced';
    const weights=BASE.map((x,i)=>hp.shape[i]*pp.shape[i]/x);
    const adjustShape=(profile,player)=>{
      const overrides=player.overrides;
      for (const [i,k] of [[0,'gb'],[2,'fb']]) {
        if (overrides?.[k]!=null) weights[i]*=overrides[k]/Math.max(.01,profile.shape[i]);
      }
    };
    adjustShape(hp,h);adjustShape(pp,p);
    if (defPlan==='ground') {weights[0]*=1.21;weights[2]*=.88;}
    if (offensePlan==='power') {weights[0]*=.90;weights[2]*=1.18;}
    const type=weight(weights,g.rng), dir=weight(hp.dir.map((x,i)=>x*.79+pp.dir[i]*.21),g.rng);
    const ev=(hp.ev[type]*.73+pp.ev[type]*.27)+normal(g.rng)*12+(h.overrides?.power||0)+fatigueEV;
    const angle=(hp.la[type]*.77+pp.la[type]*.23)+normal(g.rng)*(type===0?9:6);
    const alignment=g.alignment[g.field];
    const pos=type===0?(dir===0?(g.rng()<.5?'3B':'SS'):dir===1?(g.rng()<.5?'SS':'2B'):(g.rng()<.63?'2B':'1B')):
      ['LF','CF','RF'][dir];
    const defense=fieldRating(g,type===3?(dir===0?'3B':dir===1?'SS':'1B'):pos);
    const park=g.park;
    if (type===2||type===1&&angle>17) {
      const band=dir===0?(g.rng()<.54?0:1):dir===2?(g.rng()<.54?4:3):2;
      const roof=parkRoofClosed(park,g.sets[g.home].roof);
      const air=roof?0:(park.wind[dir]||0)-(park.distance==null?0:sum(park.wind)/3)+(g.sets[g.home].wind||0);
      const carry=park.distance ?? clamp((park.elevation||0)*.0033,0,19);
      const range=330+(ev-95)*5.15-Math.abs(angle-29)*2.65+carry+air*1.5;
      const peak=clamp(78+(angle-29)*2.4+(ev-95)*1.2,21,145);
      const x=park.fence[band]/Math.max(1,range);
      if (x<1&&4*peak*x*(1-x)>park.wall[band]) return {bases:4,dir,ev,angle,range};
      if (x<1||x<1.05&&ev>91&&g.rng()<.39) return {bases:2,dir,ev,angle,range};
    }
    const jam=clamp((hp.xhit-.29)*.27+(pp.xhit-.29)*.32,-.09,.11);
    const odds=[.245,.63,.105,.018][type]+jam-defense*.046+(alignment&&type===0?.07:0);
    if (g.rng()<clamp(odds,.008,.84)) {
      const extra=type!==0&&g.rng()<clamp(.19+(ev-90)*.012,0,.55);
      const triple=extra&&g.rng()<clamp(.045+(park.fence[dir===0?1:dir===2?3:2]-365)*.001+((h.speed??27)-27)*.013,.013,.14);
      return {bases:triple?3:extra?2:1,dir,ev,angle};
    }
    return {bases:0,type,dir,pos,ev,angle,error:type===0&&g.rng()<clamp(.018-defense*.012,.004,.055)};
  }

  // In-game fatigue (2026-12 design). Times faced: the n-th time this pitcher faces this batter today, fitted on
  // 2025–26 (controls for batter, pitcher and pitch count; vs. the 1st look, xwOBA +13.6 the 2nd time, +22.5 the 3rd).
  // Pitch count: a design curve, not a fit — real starters show no measurable pitch-count effect within their cap
  // (managers pull them first). Starters get into trouble from ~77% of the cap (~70 pitches); past the cap it grows
  // with the square, so a pitcher left in collapses. Safety limit: starters 130 pitches, relievers 2.5× cap (≤130),
  // the pitcher finishes the batter he is facing. Tested: 300 bo7 series per policy (trial-fatigue/).
  const FATIGUE=globalThis.MLB_FATIGUE??{
    // xwOBA points: slope[0] per 1.0 of load past the first knot, slope[1] past the second, quad·(load−1)² past the cap
    knots:{SP:[.55,.77],LRP:[.55,.9],MIRP:[.75,.95],SIRP:[.75,.95]},
    slope:{SP:[10,170],LRP:[10,150],MIRP:[10,150],SIRP:[10,150]}, quad:{SP:150,LRP:250,MIRP:250,SIRP:250}, max:160,
    perPoint:{k:-.010,bb:.011,ev:.022},                                                    // per xwOBA point: K and BB log-odds, EV mph
    times:{SP:{k:[.127,-.05,-.109],bb:[0,0,.03],ev:[-.15,-.05,.25]},RP:{k:[0,-.177,-.236],bb:[0,0,.03],ev:[0,.1,.4]}}};
  const armGroup=arm=>arm.usage==='starter'?'SP':arm.reliefRole??(arm.player?.pitcher.sp?'LRP':'SIRP');
  const hardCap=arm=>armGroup(arm)==='SP'?130:Math.min(130,Math.round(2.5*arm.cap));
  const mustLeave=arm=>!!arm&&arm.pc>=hardCap(arm);
  // 0 fresh · 1 past the first knot (slight) · 2 past the second knot (in trouble) · 3 past the cap
  function fatigueStage(arm) {
    const [a,b]=FATIGUE.knots[armGroup(arm)], x=arm.pc/Math.max(1,arm.cap);
    return x>=1?3:x>=b?2:x>=a?1:0;
  }
  // The pitcher on the mound has reached the safety limit and someone can replace him: no pitch until he is changed.
  const needsChange=(g,i=g.field)=>i===g.field&&mustLeave(g.state[i].arm)&&canPitchChange(g,i)&&pen(g,i).length>0;
  function fatiguePoints(arm,pc=arm.pc) {
    const grp=armGroup(arm), [a,b]=FATIGUE.knots[grp], [s1,s2]=FATIGUE.slope[grp], x=pc/Math.max(1,arm.cap);
    return Math.min(FATIGUE.max,s1*Math.max(0,x-a)+s2*Math.max(0,x-b)+FATIGUE.quad[grp]*Math.max(0,x-1)**2);
  }
  function inGameShift(arm) {
    const T=FATIGUE.times[armGroup(arm)==='SP'?'SP':'RP'], t=Math.min(3,arm.t??1)-1, f=fatiguePoints(arm);
    return {k:T.k[t]+f*FATIGUE.perPoint.k, bb:T.bb[t]+f*FATIGUE.perPoint.bb, ev:T.ev[t]+f*FATIGUE.perPoint.ev};
  }
  function inGamePitchingOdds(arm) { const s=inGameShift(arm); return [s.k,s.bb]; }
  function armStrain(arm) { return clamp(arm.carry||0,0,.45); }
  function matchupRates(g,h,p,hp,pp,role,arm=null) {
    const hr=adjustedRates(h,hp,'batter'), pr=adjustedRates(p,pp,role);
    const [kShift,bbShift]=arm?inGamePitchingOdds(arm,role):[0,0];
    const restFat=arm?armStrain(arm,role):0;
    const catcher=fieldAt(g,'C')?.hitter;
    const framing=clamp((catcher?.framing||0)*.003,-.051,.051);
    const tactic=g.sets[g.field].pitch||'balanced';
    const power=tactic==='power'?1.13:tactic==='zone'?.98:1;
    const batPlan=g.sets[offense(g)].bat;
    const parkPA=globalThis.MLB_BATTED?.parks?.[g.park?.id], parkK=parkPA?.k??1, parkBB=parkPA?.bb??1;
    const rates=[
      compete(hr[0],pr[0],.224,kShift)*(1-restFat+framing)*power*(batPlan==='contact'?.86:batPlan==='power'?1.11:1)*parkK,
      compete(hr[1],pr[1],.084,bbShift)*(1+restFat*.6-framing)*(tactic==='zone'?.76:1)*(batPlan==='patient'?1.16:1)*parkBB,
      compete(hr[2],pr[2],.011),
    ];
    return [...rates,Math.max(.1,1-sum(rates))];
  }
  function battingMatchup(g,player) {
    const arm=g.state[g.field].arm;
    const h=player.hitter, p=arm.player.pitcher, stand=battingSide(h,p);
    const hp=h.data[p.hand]||h.data.R, pp=p.data[stand];
    const projected={...arm,t:(arm.faced?.get(player.id)??0)+1};
    const role=arm.usage==='starter'||arm.usage==='bulk'&&p.sp?'sp':'rp';
    const rates=matchupRates(g,h,p,hp,pp,role,projected), total=sum(rates);
    const [k,bb,hbp,inPlay]=rates, tables=battedTables(), data=globalThis.SCOREBOOK_DATA;
    if (!tables||!data||!journal) return {k:k/total,bb:bb/total,xwoba:null};
    const distribution=matchupDistribution(tables,tables.idOf.get(h),tables.idOf.get(p),p.hand,stand);
    const fatigueEV=inGameShift(projected).ev, samples=256;
    let seed=0, cellPick=0, estimated=0, available=0;
    const rest=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    function random() {
      if (cellPick==null) return rest();
      const pick=cellPick;
      cellPick=null;
      return pick;
    }
    for(let i=0;i<samples;i++) {
      seed=Math.imul(i+1,0x9e3779b1);
      cellPick=(i+.5)/samples;
      const {ev,la}=battedTrajectory(tables,distribution,h,p,hp,pp,fatigueEV,g.sets[offense(g)].bat,g.sets[g.field].pitch,random);
      const value=journal.contactValue({ev,angle:la});
      if (value!=null) {estimated+=value;available++;}
    }
    return {k:k/total,bb:bb/total,xwoba:available?(bb*data.walk+hbp*data.hbp+inPlay*estimated/available)/total:null};
  }
  const referenceProfile={rates:[.224,.084,.011],shape:BASE,ev:[86,92,91,82],la:[-8,13,34,57],
    dir:[1/3,1/3,1/3],xhit:.29};
  const referenceHands={L:referenceProfile,R:referenceProfile};
  const referenceFielder={hitter:{framing:0,pos:Object.fromEntries(POS.map(pos=>[pos,{rating:0}]))}};
  const neutralField={lineup:POS.map(pos=>({pos,id:0})),map:new Map([[0,referenceFielder]])};
  const referencePark={fence:[330,375,400,375,330],wall:[8,8,8,8,8],wind:[0,0,0],distance:0};
  const referenceGame={field:0,home:0,sets:[{},{}],state:[neutralField],alignment:[false],park:referencePark};

  function matchupValue(h,p,starter,values) {
    const hp=h.data[p.hand]||h.data.R, pp=p.data[battingSide(h,p)];
    const rates=matchupRates(referenceGame,h,p,hp,pp,starter?'sp':'rp');
    const [,bb,hbp,inPlay]=rates;
    const contactValues=[0,values.single,values.double,values.triple,values.home_run];
    let seed=0, totalContact=0;
    const g={...referenceGame,rng:()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)};
    const samples=4096;
    for (let i=1;i<=samples;i++) {
      seed=Math.imul(i,0x9e3779b1);
      totalContact+=contactValues[contact(g,h,p,hp,pp).bases];
    }
    return (bb*values.walk+hbp*values.hit_by_pitch+inPlay*totalContact/samples)/sum(rates);
  }
  function appearanceValues(player,standard) {
    const { hands, values }=standard;
    const mean=(l,r,left)=>l*left+r*(1-left);
    const result={};
    if (player.hitter) {
      const vs=hand=>matchupValue(player.hitter,{hand,data:referenceHands},false,values);
      result.H=mean(vs('L'),vs('R'),hands.H);
    }
    if (player.pitcher) {
      const p=player.pitcher;
      function allowed(starter) {
        const vs=side=>matchupValue({side,data:referenceHands,speed:27},p,starter,values);
        return -mean(vs('L'),vs('R'),hands.P[p.hand]);
      }
      if (p.sp) result.SP=allowed(true);
      if (p.rp||!p.sp) result.RP=allowed(false);
    }
    return result;
  }
  function appearanceScore(value,cohort) {
    if (cohort.length<2) return 70;
    let lo=0,hi=cohort.length;
    while (lo<hi) {
      const mid=(lo+hi)>>1;
      if (cohort[mid]<value) lo=mid+1;
      else hi=mid;
    }
    return Math.round(40+59*Math.min(1,lo/(cohort.length-1)));
  }

  function outInPlay(g,ball,batter,runner) {
    const s=g.state[offense(g)], before=g.outs, [r1,r2,r3]=g.bases, run=g.sets[offense(g)].run||0;
    const speedOf=r=>{const x=s.map.get(r.id)?.hitter;return (x?.overrides?.speed??x?.speed)??27;};
    const nameOf=r=>s.map.get(r.id)?.name??'';
    const addOut=()=>{g.outs++;g.state[g.field].arm.outs++;};
    let text=['滾地出局','平飛接殺','飛球接殺','高飛小球出局'][ball.type], code=['GO','LO','FO','PO'][ball.type];
    const sigmoid=x=>1/(1+Math.exp(-x));
    if (ball.type===0) {
      const right=ball.pos==='2B'||ball.pos==='1B';
      if (before<2&&r1&&g.rng()<(right&&ball.pos==='1B'?RUN.fcFirst:RUN.fcMiddle)) {
        // fielder's choice: the forced runner from first is retired, the batter reaches
        runner.pitcher=r1.pitcher;
        runner.automatic=r1.automatic;
        addOut();
        const nb=[runner,null,null];
        if (r2) nb[2]=r2;
        if (r3) {
          if (r2||g.rng()<(g.alignment[g.field]?RUN.third.drawnIn:RUN.third.left)) score(g,r3,batter);
          else if (!nb[2]) nb[2]=r3;
        }
        g.bases=nb;
        return {text:'野手選擇，'+nameOf(r1)+' 在二壘被封殺',code:'FC'};
      }
      addOut();
      if (g.outs>=3) return {text,code};
      const nb=[null,null,null];
      let scored=false, moved=false;
      if (r3) {
        const p=r1&&r2?1:g.alignment[g.field]?RUN.third.drawnIn:right?RUN.third.right:RUN.third.left;
        if (g.rng()<clamp(p+.03*(speedOf(r3)-27)+.05*run,.03,1)) {score(g,r3,batter);scored=true;} else nb[2]=r3;
      }
      if (r2) {
        const p=r1?1:(right?RUN.second.right:RUN.second.left);
        if (!nb[2]&&g.rng()<clamp(p+.04*(speedOf(r2)-27)+.05*run,.03,1)) {nb[2]=r2;moved=true;} else nb[1]=r2;
      }
      if (r1) {nb[1]=r1;moved=true;}
      g.bases=nb;
      return {text:scored?'滾地出局，三壘跑者得分':moved?'滾地出局，跑者推進':text,code};
    }
    addOut();
    const outfield=['LF','CF','RF'].includes(ball.pos);
    if (!outfield||ball.type===3||g.outs>=3) return {text,code};
    const deep=ball.range||250, arm=fieldAt(g,ball.pos)?.hitter?.arm||0, nb=[r1,r2,r3];
    if (r3&&g.rng()<clamp(sigmoid((deep-RUN.tag3)/22)+.03*(speedOf(r3)-27)+.05*run-arm*.01,0,.98)) {
      nb[2]=null;
      if (g.rng()<clamp(.03+arm*.004,.005,.08)) {addOut();text+='，'+nameOf(r3)+' 回本壘遭觸殺';}
      else {score(g,r3,batter);text='高飛犧牲打';code='SF';}
    }
    if (g.outs<3&&r2&&!nb[2]&&g.rng()<clamp(sigmoid((deep-(ball.pos==='LF'?RUN.tag2LF:RUN.tag2))/18)+.03*(speedOf(r2)-27),0,.95)) {
      nb[2]=r2;nb[1]=null;if (code!=='SF') text+='，二壘跑者推進';
    }
    if (g.outs<3&&r1&&!nb[1]&&g.rng()<sigmoid((deep-RUN.tag1)/14)*.6) {nb[1]=r1;nb[0]=null;}
    g.bases=nb;
    return {text,code};
  }
  // Between pitches: wild pitches, passed balls and balks move every runner up; pickoffs retire the runner at first.
  function loosePlay(g) {
    if (!g.bases.some(Boolean)) return false;
    const s=g.state[offense(g)], arm=g.state[g.field].arm, u=g.rng();
    if (u<RUN.loose) {
      const [r1,r2,r3]=g.bases, kind=g.rng(), label=kind<.78?'暴投':kind<.91?'捕逸':'投手犯規';
      const scoring=g.runCharges&&journal.scoringSnapshot(g);
      if (r3) score(g,r3,null);
      g.bases=[null,r1,r2];
      if (scoring) journal.noteScoringPlay(g,scoring,label==='捕逸'?'PB':'');
      g.log.push(label+'，跑者各推進一個壘包'+(r3?'，'+s.map.get(r3.id)?.name+' 回本壘得分':''));
      return false;
    }
    if (u<RUN.loose+RUN.pickoff&&g.bases[0]) {
      const r=g.bases[0];
      const scoring=g.runCharges&&journal.scoringSnapshot(g);
      g.bases[0]=null;g.outs++;arm.outs++;
      g.log.push(s.map.get(r.id)?.name+' 遭牽制出局');
      if (scoring) journal.noteScoringPlay(g,scoring);
      if (g.outs>=3) {nextHalf(g);return true;}
    }
    return false;
  }
  // Pitches in a plate appearance (pitchcount.js): drawn from the 2026 distribution for the outcome. Strikeouts and balls in
  // play are tilted by the batter and pitcher (P ∝ P·e^(θn)); walk and hit-by-pitch lengths are not player traits. The
  // patient plan is a tilt too. Wild pitches and passed balls are already inside these counts.
  function pitchCount(g,category,pitcherId,hitterId,batPlan) {
    const P=globalThis.MLB_PITCHCOUNT;
    if (!P) return null;
    const kind=category==='bunt'?'bunt':['K','BB','HBP','inplay'][category], dist=P.dist[kind];
    const theta=P.tilted.includes(kind)?(P.pitcher[pitcherId]||0)+(P.batter[hitterId]||0)+(batPlan==='patient'?P.patient:0):0;
    let total=0;
    const w=dist.map((q,n)=>{const x=q*Math.exp(theta*n);total+=x;return x;});
    let u=g.rng()*total;
    for (let n=0;n<w.length;n++) { u-=w[n]; if (u<=0) return n; }
    return w.length-1;
  }
  function step(g, command='normal') {
    if (g.done||needsChange(g)) return false;
    g.newHalf=false;
    if (command==='normal'&&loosePlay(g)) {
      if (g.winTimeline) journal?.noteSituation(g);
      return true;
    }
    const before=g.winTimeline?journal?.noteSituation(g):null;
    const scoring=g.runCharges&&journal.scoringSnapshot(g);
    const i=offense(g), s=g.state[i], def=g.state[g.field], h=currentH(g), arm=def.arm;
    if (!h) throw Error('打序缺少球員');
    arm.canLeave=false;
    const p=arm.player.pitcher, hp=h.hitter.data[p.hand]||h.hitter.data.R, pp=p.data[battingSide(h.hitter,p)];
    arm.t=(arm.faced?.get(h.id)??0)+1;
    const rates=matchupRates(g,h.hitter,p,hp,pp,arm.usage==='starter'||arm.usage==='bulk'&&p.sp?'sp':'rp',arm);
    const batPlan=g.sets[i].bat;
    const batter=boxBat(s,h.id), runner={id:h.id,pitcher:arm};
    const category=command==='ibb'?'ibb':command==='bunt'?'bunt':weight(rates,g.rng);
    const pitches=category==='ibb'?0:pitchCount(g,category,arm.id,h.id,batPlan)??(category==='bunt'?2:Math.round(clamp((p.ppa||3.9)+normal(g.rng)*1.24+
      (category===0?.6:category===1?1.05:-.12)+(batPlan==='patient'?.35:0),1,11)));
    const pcBefore=arm.pc;
    (arm.faced??=new Map()).set(h.id,arm.t);
    arm.bf++;arm.pc+=pitches;batter.pa++;
    let text, code, ball=null;
    const addOut=(k=1)=>{g.outs+=k;arm.outs+=k;};
    if (category===0) {addOut();arm.k++;batter.k++;text='三振';code='K';}
    else if (category===1||category===2||category==='ibb') {
      if (category!==2) {arm.bb++;batter.bb++;}
      forceAdvance(g,runner,batter);
      text=category===2?'觸身球':category==='ibb'?'故意保送':'四壞保送';
      code=category===2?'HBP':category==='ibb'?'IBB':'BB';
    } else if (category==='bunt') {
      if (g.rng()<.73&&g.bases.slice(0,2).some(Boolean)&&!g.bases[2]&&g.outs<2) {
        const [a,b]=g.bases;g.bases=[null,a,b];addOut();text='犧牲觸擊，跑者推進';code='SH';
      } else if (g.rng()<.55) {addOut();text='觸擊出局';code='GO';}
      else {batter.h++;arm.h++;g.hits[i]++;forceAdvance(g,runner,batter);text='觸擊安打';code='1B';}
    } else {
      // Use the same start-of-PA workload as the strikeout and walk model.
      const fatigueEV=inGameShift({...arm,pc:pcBefore}).ev;
      ball=contact(g,h.hitter,p,hp,pp,fatigueEV);
      const dir=['左外野','中外野','右外野'][ball.dir];
      if (ball.bases) {
        g.hits[i]++;batter.h++;arm.h++;if (ball.bases===4) batter.hr++;
        hit(g,ball.bases,runner,batter,ball.dir,ball);
        code=['','1B','2B','3B','HR'][ball.bases];
        text=dir+['','一壘安打','二壘安打','三壘安打','全壘打'][ball.bases]+
          (g.sets[i].detail&&ball.ev?(' · '+Math.round(ball.ev)+' mph / '+Math.round(ball.angle)+'°'):'');
      } else if (ball.error) {g.errors[g.field]++;forceAdvance(g,runner,null);text=ball.pos+' 守備失誤';code='E';}
      else if (ball.type===0&&g.bases[0]&&g.outs<2&&g.rng()<RUN.dp+fieldRating(g,ball.pos)*.09-((h.hitter.speed??27)-27)*.04) {
        const before=g.outs, [,r2,r3]=g.bases;
        addOut(2);g.bases[0]=null;text='滾地雙殺';code='DP';
        if (before===0) { // the other runners can still move up behind a 6-4-3 with nobody out
          if (r3&&g.rng()<.55) {score(g,r3,null);g.bases[2]=null;text+='，三壘跑者得分';}
          if (r2&&!g.bases[2]&&g.rng()<.6) {g.bases[2]=r2;g.bases[1]=null;}
        }
      } else ({text,code}=outInPlay(g,ball,batter,runner));
    }
    g.alignment[g.field]=false;
    g.log.push(h.name+' · '+text);
    const play={i,hitter:h.id,pitcher:arm.id,slot:s.bi,inning:g.inning,code,text,pitches,ball};
    g.plays.push(play);
    s.bi=(s.bi+1)%9;
    if (scoring) journal.noteScoringPlay(g,scoring,category==='bunt'&&code==='1B'?'BUNT_HIT':code,runner);
    if (g.inning>=9&&i===g.home&&g.scores[i]>g.scores[1-i]) g.done=true;
    else if (g.outs>=3) nextHalf(g);
    if (before!=null) journal.notePlay(g,play,before);
    return true;
  }
  function due(g,i,quantity=3) {
    const s=g.state[i];
    return Array.from({length:quantity},(_,k)=>s.map.get(s.lineup[(s.bi+k)%9].id));
  }
  function projectedReliefRisk(g,arm,next) {
    const p=arm.player.pitcher;
    return sum(next.map((player,index)=>{
      const h=player.hitter, hp=h.data[p.hand]||h.data.R, pp=p.data[battingSide(h,p)];
      const projected={...arm,pc:arm.pc+index*(p.ppa||3.9),t:(arm.faced?.get(player.id)??0)+1};
      const rates=matchupRates(g,h,p,hp,pp,'rp',projected);
      const [,walk,hbp,contact]=rates;
      // This estimate guides pitcher selection. Live contact uses the full batted-ball model.
      const hit=compete(hp.xhit,pp.xhit,.29), ev=inGameShift(projected).ev;
      const onContact=clamp(.066+1.17*hit+.015*ev,.18,.86);
      return (.69*walk+.72*hbp+onContact*contact)/sum(rates);
    }))/next.length;
  }
  function bullpenSeriesContext(g,i) {
    const {schedule,index,wins}=g.seriesContext;
    const homeWin=journal?.chance(g)??.5;
    const homeAfterRun=journal?.chance({...g,scores:g.scores.map((runs,j)=>runs+Number(j===g.home))})??.6;
    const awayAfterRun=journal?.chance({...g,scores:g.scores.map((runs,j)=>runs+Number(j!==g.home))})??.4;
    const leverage=clamp((homeAfterRun-awayAfterRun)/.20,.18,2.5);
    const myWin=g.home===i?homeWin:1-homeWin;
    const nextProbability=Number(wins[i]+1<schedule.win)*myWin+Number(wins[1-i]+1<schedule.win)*(1-myWin);
    return {nextDay:schedule.days[index+1],nextProbability,leverage};
  }
  function isKeyReliefSituation(g,arm) {
    const i=g.field, gap=Math.abs(g.scores[i]-g.scores[1-i]);
    if (g.inning<6||gap>Math.max(2,1+count(g.bases,Boolean))) return false;
    const ratings=globalThis.MLB_OVERALL?.players;
    const overall=p=>ratings?.[p.id]?.RP?.score??ratings?.[p.id]?.SP?.score??-1;
    const current=overall(arm.player);
    const rank=teamPlayers(g.teams[i],'P').filter(p=>p.id!==arm.id&&bullpenPlan(g.sets[i],p).ready&&
      (overall(p)>current||overall(p)===current&&p.id<arm.id)).length;
    return rank<3;
  }
  function shouldExtendRelief(g,options) {
    const i=g.field, arm=g.state[i].arm;
    if (!g.seriesContext||arm.usage!=='relief'||g.state[i].bulk!=null||arm.runs>=4||!isKeyReliefSituation(g,arm)) return false;
    const target=reliefTarget(arm);
    if (arm.pc<arm.cap&&(target==null||arm.outs<target)||arm.reliefRole==='SIRP'&&arm.outs>=6||arm.pc>=arm.cap*1.30) return false;
    const next=due(g,1-i,g.outs===2?1:2);
    const {nextDay,nextProbability,leverage}=bullpenSeriesContext(g,i);
    function evaluate(candidate) {
      const {player:p,pc}=candidate;
      const add=Math.round(next.length*(p.pitcher.ppa||3.9));
      const risk=projectedReliefRisk(g,candidate,next);
      const freshCap=capacity(p,{},g.day,false);
      const planned=pitches=>({...g.history,[p.id]:[...(g.history[p.id]??[]),
        {day:g.day,pc:pitches,starter:false,reliefRole:candidate.reliefRole}]});
      const futureCost=nextDay==null?0:.075*(capacity(p,planned(pc),nextDay,false)-capacity(p,planned(pc+add),nextDay,false))
        /Math.max(1,freshCap)*nextProbability;
      return {risk,value:risk*leverage+futureCost};
    }
    const current=evaluate(arm);
    return options.every(p=>{
      const replacement=evaluate({player:p,pc:0,cap:capacity(p,g.history,g.day,false),
        carry:carryover(p,g.history,g.day),reliefRole:bullpenRole(p)});
      return current.risk+.005<replacement.risk&&current.value+.004<replacement.value;
    });
  }
  function aiMoves(g, controlled) {
    const i=g.field, o=offense(g), arm=g.state[i].arm;
    const gap=g.scores[i]-g.scores[o];
    const forced=mustLeave(arm)&&canPitchChange(g,i);
    if (controlled(i)&&canPitchChange(g,i)) {
      let options=pen(g,i).filter(p=>fresh(p,g.history,g.day)>24);
      if (forced&&!options.length) options=pen(g,i);
      const target=reliefTarget(arm);
      const changeDue=arm.pc>=arm.cap||arm.runs>=4||arm.starter&&arm.bf>=18&&g.inning>=6&&Math.abs(gap)<=2||
        target!=null&&arm.outs>=target||arm.starter&&g.inning>=9&&gap>0&&gap<=3&&g.outs===0&&arm.pc>=arm.cap*.70;
      if (options.length&&(forced||changeDue&&!shouldExtendRelief(g,options))) {
        const next=due(g,o);
        const group=gap<=-3||gap>=5?'loss':g.inning>=8&&gap>=0&&gap<=3?'win':'setup';
        function value(p) {
          const leverage=g.inning>=7&&gap>=-2&&gap<=3;
          return sum(next.map(h=>pitchingQuality(p,battingSide(h.hitter,p.pitcher))))/next.length+
            fresh(p,g.history,g.day)*.19+(leverage&&g.sets[i].closer===p.id?4:0)+
            (g.sets[i].bullpen&&bullpenPlan(g.sets[i],p).group===group?9:0)+
            (g.inning<7?({LRP:4,MIRP:2})[bullpenRole(p)]??0:0);
        }
        const plan=g.state[i].bulk;
        changePitcher(g,options.find(p=>p.id===plan)?.id??options.sort((a,b)=>value(b)-value(a))[0].id);
      }
    }
    if (controlled(o)&&g.inning>=7&&Math.abs(gap)<=2&&g.bases.slice(1).some(Boolean)) {
      const h=currentH(g), hand=g.state[i].arm.player.pitcher.hand;
      const value=p=>p.hitter.data[hand].xhit*120+p.hitter.data[hand].rates[1]*45-p.hitter.data[hand].rates[0]*42;
      const pos=g.state[o].lineup[g.state[o].bi].pos;
      const b=bench(g,o).filter(p=>fits(p,pos)).sort((a,b)=>value(b)-value(a))[0];
      if (b&&value(b)>value(h)+5.5) changeBatter(g,b.id);
    }
    if (controlled(o)) automaticSteal(g);
  }
  function automaticSteal(g) {
    if (g.done||g.outs>=3) return;
    const second=g.bases[0]&&!g.bases[1], third=g.bases[1]&&!g.bases[2]&&g.outs<2;
    if (!second&&!third) return;
    const o=offense(g), st=g.state[o], run=g.sets[o].run||0, gap=Math.abs(g.scores[o]-g.scores[g.field]);
    // each runner's 2026 attempts per Statcast steal opportunity, pulled toward the league rate
    const propensity=h=>(h.attempts+40*RUN.stealPrior)/((h.sbo||0)+40);
    const pitcher=g.state[g.field].arm?.player;
    const mood=(1+.38*run)*(g.inning>=7&&gap>=4?.35:1)*(pitcher?.pitcher?.hand==='L'?.8:1)*Math.exp((globalThis.MLB_HOLD?.[pitcher?.id]??0)/100);
    if (second) {
      const h=st.map.get(g.bases[0].id)?.hitter;
      if (h&&g.rng()<clamp(RUN.steal2*propensity(h)*mood,0,.6)) {steal(g,0,true);return;}
    }
    if (third) {
      const h=st.map.get(g.bases[1].id)?.hitter;
      if (h&&g.rng()<clamp(RUN.steal3*propensity(h)*mood,0,.3)) steal(g,1,true);
    }
  }
  function record(g) {
    g.state.forEach(s=>s.stints.forEach(x=>{
      if (!x.pc) return;
      if (!g.history[x.id]) g.history[x.id]=[];
      g.history[x.id].push({day:g.day,pc:x.pc,starter:x.starter,reliefRole:x.reliefRole});
    }));
  }
  // Rates with skill priors from batted.js: hitters' walks (chase-rate prior). Pitchers' strikeouts stay as in
  // data.js (each pitcher's own history), unless a batted.js build provides pitcherK.
  (function applyRatePriors() {
    const B=globalThis.MLB_BATTED, D=globalThis.MLB_DATA;
    if (!B||!D) return;
    for (const player of D.players) {
      const bb=player.hitter&&B.hitterBB?.[player.id], k=player.pitcher&&B.pitcherK?.[player.id];
      ['L','R'].forEach((side,i)=>{
        const h=player.hitter?.data[side], p=player.pitcher?.data[side];
        if (bb&&h) player.hitter.data[side]={...h,rates:[h.rates[0],bb[i],h.rates[2]]};
        if (k&&p) player.pitcher.data[side]={...p,rates:[k[i],p.rates[1],p.rates[2]]};
      });
    }
  })();
  globalThis.Dugout={POS,openDraft,bid,pass,nominate,nominationChoices,nominationLimits,nominationRequiredPools,canSkipNomination,skipNomination,mustBid,capBid,aiDraft,defaultLineup,draftSlots,moveDraftSlot,legalTrade,trade,teamPlayers,
    gameSchedule,postponeGame,stealChance,parkRoofClosed,rollRain,isRainout,recommendStarter,startGame,step,steal,bench,pen,canPitchChange,changePitcher,changeBatter,
    swapPositions,aiMoves,pitchCount,due,currentH,fielders,fresh,capacity,bullpenRole,mustLeave,needsChange,fatigueStage,hardCap,fatiguePoints,inGameShift,bullpenPlan,bullpenGroups,canBeSecondStarter,reliefTarget,battingSide,record,offense,hittingQuality,
    pitchingQuality,rosterNeeds,adjustedRates,appearanceValues,appearanceScore,automaticSteal,battingMatchup};
})();
