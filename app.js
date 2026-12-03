(function () {
  'use strict';
  const E=globalThis.Dugout, data=globalThis.MLB_DATA;
  const overall=globalThis.MLB_OVERALL?.players, positionalRuns=globalThis.MLB_OVERALL?.positional;
  const root=document.getElementById('app');
  if (!E||!data) return;
  const label={elite:'原版菁英',original:'原版其他球員',role:'2026 角色球員',injured:'2026 傷停球員',rookie:'2026 首登新秀'};
  const format={single:'單場',bo3:'三戰兩勝',bo5:'五戰三勝',bo7:'七戰四勝'};
  const seriesFormats=mode=>mode==='two'?['bo5','bo7']:['single','bo3','bo7'];
  const reliefLabel={SIRP:'單局後援',MIRP:'跨局後援',LRP:'長後援'};
  const control={bat:{balanced:'均衡',contact:'重視擊球',patient:'耐心選球',power:'追求長打'},
    pitch:{balanced:'均衡',zone:'攻擊好球帶',power:'追求三振',ground:'誘導滾地'}};
  const U=globalThis.ScoreUI, esc=U.escape;
  const motion=globalThis.NominationMotion, book=globalThis.GameScorebook;
  const pct=x=>x==null?'—':(x*100).toFixed(1)+'%';
  const display=x=>x==null||x===''?'—':esc(x);
  const decimal=x=>x==null?'—':x.toFixed(3).replace(/^0(?=\.)/,'');
  const battingSplit=(h,side)=>{
    const split=h.splits?.[side];
    return [decimal(split?.woba),decimal(split?.iso),pct(split?.k)];
  };
  const secondaryPositions=h=>Object.keys(h.pos).filter(pos=>pos!==h.main&&pos!=='DH');
  const metrics=items=>`<dl class="metrics">${items.map(([name,value,unit])=>`<div><dt>${esc(name)}</dt><dd>${display(value)}${unit&&value!=null?' <span>'+esc(unit)+'</span>':''}</dd></div>`).join('')}</dl>`;
  const options=(pairs,value)=>pairs.map(([k,v])=>`<option value="${esc(k)}" ${String(k)===String(value)?'selected':''}>${esc(v)}</option>`).join('');
  const table=(headers,rows,label,rowHeading)=>`<div class="wide-table"${label?` tabindex="0" role="region" aria-label="${esc(label)}"`:''}><table><thead><tr>${headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')}</tr></thead><tbody>${rows.map(r=>'<tr>'+r.map((x,i)=>i===0&&rowHeading?`<th scope="row">${rowHeading(x)}</th>`:`<td>${esc(x)}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
  const parkOptions=data.parks.map(p=>[p.id,p.name]);
  const players=new Map(data.players.map(p=>[p.id,p]));
  const rookiePitchRoles=new Map(data.players.filter(p=>p.rookie&&p.pitcher).map(p=>[p.id,{sp:p.pitcher.sp,rp:p.pitcher.rp}]));
  const appearanceScores=new WeakMap();
  const baseSettings={mode:'solo',format:'bo3',draftMode:'blind',budget:220,lots:78,pools:['elite','original','role','rookie'],
    teams:[{name:'A 隊',hitters:13,park:data.parks.find(p=>p.id===3)?.id??data.parks[0].id},
      {name:'B 隊',hitters:13,park:data.parks.find(p=>p.team==='SEA')?.id??data.parks[1].id}]};
  let phase='setup',settings=structuredClone(baseSettings),draft=null,teams=null,series=null,game=null,sets=null,trade=null;
  let resultScope='game';
  let message='', savedNotice=false, clock=null, auto=false, playerEditor=811315;
  let nominationPending=false, auctionTimer=null;
  const rookieStorageKey='mlb-local-rookie-profiles';
  let saved={};
  try {saved=JSON.parse(localStorage.getItem(rookieStorageKey)||'{}')||{};} catch {}
  const isHuman=i=>settings.mode==='two'||i===0;
  for (const [id,o] of Object.entries(saved)) {
    if (!players.has(Number(id))) continue;
    applyOverride(players.get(Number(id)),o);
  }
  const gameNo=()=>series.games.length+1;
  const requiredPools=()=>boardDraft()?E.nominationRequiredPools:[];
  const activePools=()=>new Set([...settings.pools,...requiredPools()]);
  const selectedPlayers=(pools=activePools())=>[...players.values()].filter(p=>p.pools.some(k=>pools.has(k)));
  const parkBy=id=>data.parks.find(p=>p.id===Number(id));
  const teamName=i=>teams?.[i]?.name||settings.teams[i].name||('球隊 '+(i+1));
  const seatTag=U.seat;
  let speed=410, inspected=null, plannedTeam=0, orderPick=null, tradeFilters=['all','all'];
  let draftPick=null, draftPositionNotice=null;
  let pitchPrompt=null, promptSeen=new WeakMap();   // pitching-change dialog for a human-managed defense
  const controlAttr=(task,extra='')=>' data-task="'+task+'" '+extra;
  const button=(task,title,opts={})=>`<button type="button" class="${opts.cls||''}"${controlAttr(task,opts.extra||'')} ${opts.disabled?'disabled':''}>${esc(title)}</button>`;
  const notice=()=>message?`<p class="${savedNotice?'notice-ok':'warn'}" role="${savedNotice?'status':'alert'}">${esc(message)}</p>`:'';
  const heading=(title,subtitle,aside='')=>`<div class="headline"><div><h1>${esc(title)}</h1>${subtitle?'<p>'+esc(subtitle)+'</p>':''}</div>${aside}</div>`;
  const pitcherRole=p=>{
    const q=p.pitcher;
    if (p.rookie) return q.sp?(q.rp?'SP / RP':'SP'):'RP';
    if (!q.sp) return E.bullpenRole(p);
    return q.rp?'SP / '+E.bullpenRole(p):'SP';
  };
  const rolename=p=>p.hitter&&p.pitcher?'二刀流 · '+pitcherRole(p):p.hitter?p.hitter.main:pitcherRole(p);
  const battingHand=p=>({L:'左打',R:'右打',S:'左右開弓'})[p.hitter?.side];
  const seasonYear=p=>p.seasonYear??data.source.season;
  const historicalSeason=p=>seasonYear(p)!==data.source.season;
  const seasonSuffix=p=>historicalSeason(p)?` · ${seasonYear(p)} 例行賽`:'';
  function applyOverride(player,o) {
    appearanceScores.delete(player);
    if (player.hitter&&o.hitter) {
      const {main,defense,...rate}=o.hitter;
      if (main) player.hitter.main=main;
      for (const [pos,value] of Object.entries(defense||{})) {
        if (pos==='DH') continue;
        player.hitter.pos[pos]={inn:player.hitter.pos[pos]?.inn||0,rating:value};
      }
      player.hitter.overrides={...player.hitter.overrides,...rate};
    }
    if (player.pitcher&&o.pitcher) {
      const {spCap,rpCap,sp,rp,...rate}=o.pitcher;
      if (spCap!=null) player.pitcher.spCap=spCap;
      if (rpCap!=null) player.pitcher.rpCap=rpCap;
      const eligible=rookiePitchRoles.get(player.id);
      if (sp!=null&&eligible) player.pitcher.sp=eligible.sp&&sp;
      if (rp!=null&&eligible) player.pitcher.rp=eligible.rp&&rp;
      player.pitcher.overrides={...player.pitcher.overrides,...rate};
    }
  }
  function poolSummary() {
    const counts=Object.fromEntries(Object.keys(label).map(k=>[k,0]));
    const keys=activePools(), pool=selectedPlayers(keys);
    for (const player of pool) counts[Object.keys(label).find(k=>keys.has(k)&&player.pools.includes(k))]++;
    const parts=Object.entries(counts).filter(([,n])=>n>0);
    return `<div class="pool-total">
      <span class="eyeline">合計入籤合格球員 <span lang="en">TOTAL DRAFT ELIGIBLE</span></span>
      <div class="spread"><strong id="pool-count">${pool.length.toLocaleString('zh-TW')}</strong><span>人</span><b class="tag safe-tag">${pool.length?'POOL ACTIVE':'尚未選擇'}</b></div>
      <div class="pool-bar" aria-hidden="true">${parts.map(([k,n])=>`<i class="pool-${k}" style="flex:${n}"></i>`).join('')}</div>
      <div class="pool-share">${parts.map(([k,n])=>`<span>${label[k]} ${Math.round(n/pool.length*100)}%</span>`).join('')}</div>
    </div>`;
  }
  function poolOptions() {
    const keys=activePools(), required=requiredPools();
    return Object.entries(label).map(([k,v])=>`<label class="check"><input type="checkbox" name="pool" value="${k}" ${keys.has(k)?'checked':''} ${required.includes(k)?'disabled':''}><span>${v}</span><small><b>${data.source.counts[k]}</b> 名</small></label>`).join('');
  }
  function setupPark(park) {
    const {home,bases,fence,outline,walls,mound}=ScoreField.fieldLayout(250,160,park.fence,ScoreField.profileOf(park));
    const pts=vertices=>vertices.map(([x,y])=>x.toFixed(1)+','+y.toFixed(1)).join(' ');
    // walls 14 ft and up drawn heavier, in proportion to height
    const tall=walls?outline.slice(0,-1).map((p,i)=>[p,outline[i+1],(walls[i]+walls[i+1])/2]).filter(([,,h])=>h>=14):[];
    const zones=ScoreField.wallZones(park);
    return `<div class="park-profile">
      <svg viewBox="0 29 250 111" role="img" aria-label="${esc(park.name)} 外野分區牆距">
        <polygon class="park-dirt" points="${pts([home,...bases])}"/>
        <polyline class="park-outline" points="${pts([home,...outline,home])}"/>
        ${tall.map(([a,b,h])=>`<line class="park-wall-tall" x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" style="stroke-width:${(1.4+(h-8)/9).toFixed(2)}"/>`).join('')}
        <circle cx="${mound[0]}" cy="${mound[1]}" r="1.7"/>
        ${fence.map(([x,y],i)=>`<text x="${x}" y="${y-5}" text-anchor="middle">${park.fence[i]}′</text>`).join('')}
      </svg>
      <div class="park-distances">${park.fence.map((dist,i)=>`<span>${['LF','LC','CF','RC','RF'][i]} <b>${dist}</b></span>`).join('')}</div>
      ${zones?`<div class="park-walls">有效牆高 <span lang="en">WALL</span> ${['LF','CF','RF'].map(k=>`<span${zones[k]>=14?' class="tall"':''}>${k} <b>${zones[k]}′</b></span>`).join('')}</div>`:''}
    </div>`;
  }
  function formatPicker() {
    return U.segment('format','賽制 <span lang="en">SERIES FORMAT</span>',
      seriesFormats(settings.mode).map(key=>[key,format[key]]),settings.format);
  }
  const boardDraft=()=>settings.draftMode==='board';
  const draftTicketLimit=()=>boardDraft()?E.nominationLimits.tickets:settings.lots;
  const draftTicketNote=()=>boardDraft()
    ?`固定 ${E.nominationLimits.tickets} 籤，每隊最多跳過 ${E.nominationLimits.skips} 次。每次跳過消耗 1 籤。`
    :'52–200 籤，必要時加開補位籤';
  function settingsView() {
    const specification=(number,title,en)=>U.section('■ '+number+' · '+title,en);
    return heading(U.gameName,'開賽設定','<span class="header-meta">26 人名單 · 雙隊本地對戰模式</span>')+`
      <form id="setup-form">
        <div class="setup-grid">
          <div class="setup-left">
            <section class="setup-section">
              ${specification('01','對戰規則','Rule Specifications')}
              <div class="team-settings setup-rules">
                ${U.segment('mode','遊玩方式 <span lang="en">MODE</span>',[['solo','單人對電腦'],['two','同機雙人']],settings.mode)}
                <div id="series-format">${formatPicker()}</div>
                <div>${U.segment('draftMode','選秀玩法 <span lang="en">DRAFT STYLE</span>',[['blind','盲標'],['board','三選一提名']],settings.draftMode||'blind')}
                <small>盲標一次揭曉一名球員，雙方輪流出價。三選一由提名方挑一名先開價。按跳過會將三張牌放回牌底，發出新一手。</small></div>
                <label>每隊預算 <span lang="en">TEAM BUDGET</span><span class="number-input"><i>$</i><input name="budget" type="number" min="100" max="1000" value="${settings.budget}" required></span><small>100–1000 鎂，每缺額保留 $1</small></label>
                <label>抽籤上限 <span lang="en">DRAFT TICKETS</span><span class="number-input"><input name="lots" type="number" min="52" max="200" value="${draftTicketLimit()}" aria-describedby="draft-ticket-note" ${boardDraft()?'disabled':'required'}><i>籤</i></span><small id="draft-ticket-note">${draftTicketNote()}</small></label>
              </div>
            </section>
            <section class="setup-section">
              ${specification('02','球隊陣容與主場','Team Allocation & Ballpark')}
              <div class="setup-teams">${settings.teams.map((t,i)=>{
                const park=parkBy(t.park);
                return `<section class="setup-team team-shade-${i}" aria-label="${i===0?'A':'B'} 隊設定">
                  <header>${seatTag(i)} <b lang="en">TEAM ${i===0?'A':'B'}</b></header>
                  <label>球隊名稱 <span lang="en">NAME</span><input name="name${i}" maxlength="24" value="${esc(t.name)}" required></label>
                  ${U.segment('hitters'+i,'名單配比 <span lang="en">ROSTER BREAKDOWN</span>',[[13,'13 野手 / 13 投手'],[14,'14 野手 / 12 投手']],t.hitters)}
                  <label>主場選擇 <span lang="en">HOME BALLPARK</span><select name="park${i}">${options(parkOptions,t.park)}</select></label>
                  <p class="park-factors" id="park-factors-${i}">${parkFactors(park)}</p>
                  <div class="spread park-caption"><strong>外野規格 <span lang="en">FIELD PROFILE</span></strong><small id="park-name-${i}">${esc(park.name)}</small></div>
                  <div id="park-${i}">${setupPark(park)}</div>
                </section>`;
              }).join('')}</div>
            </section>
          </div>
          <section class="setup-section setup-pools">
            ${specification('03','球員池設定','Player Pool Audit')}
            <div id="pool-summary">${poolSummary()}</div>
            <h3 class="eyeline">選秀籤名冊分類 <span lang="en">CLASSIFICATION FILTER</span></h3>
            <div id="pool-options" class="pool-options">${poolOptions()}</div>
            <p id="pool-constraint" class="fact-line" ${boardDraft()?'':'hidden'}>三選一固定納入原版菁英、原版其他與 2026 角色球員。</p>
            <div class="pool-foot"><p>角色池與傷停池採同一門檻。野手至少 150 打席或 250 守備局，投手至少 30 局，或至少 20 局且後援 20 場。傷停球員最近一次出賽的 MLB 例行賽須為 2023 年或之後。<br>重複入池只占一張籤。每隊有 5 個先發名額。牛棚名額須有後援適性。</p>${button('editor','編輯新秀能力與權重')}</div>
          </section>
        </div>
        ${notice()}
        <div class="setup-actions"><p>球員池 <b id="setup-pool-footer">${selectedPlayers().length.toLocaleString('zh-TW')}</b> 人 · 抽籤上限 <b id="setup-lots-footer">${draftTicketLimit()}</b> 籤</p>
          <div class="action">${button('reset-setup','重設為預設')}<button class="primary" type="submit">開始競標 ${U.icon('next')}</button></div>
        </div>
      </form>`;
  }
  function parkFactors(park) {
    const f=park?.benchmark;
    return f?`得分 <b>${display(f.runs)}</b>　全壘打 <b>${display(f.hr)}</b> <span>聯盟平均 100</span>`:'球場係數 —';
  }
  const hitMetrics=[
    ['avg','打擊率',3],['obp','上壘率',3],['slg','長打率',3],['ops','OPS',3],
    ['hr','全壘打'],['sb','盜壘'],['pa','打席數'],['k','三振率',1,'%'],['bb','保送率',1,'%'],
  ];
  const contactMetrics=[
    ['xwoba','xwOBA',3],['hard','HardHit%',1,'%'],['barrel','Barrel%',1,'%'],
    ['ev','平均擊球初速',1,'mph'],['speed','衝刺速度',1,'ft/s'],
  ];
  const fieldMetrics=[
    ['oaa','OAA'],['frv','守備跑分',1,'','frv','Fielding Run Value（FRV）'],['fieldIP','守備局數',null,'','fieldOuts'],
  ];
  const catchingMetrics=[['frame','接捕跑分',1],['block','擋球跑分',1],['caught','阻殺跑分',1]];
  const pitchMetrics=[
    ['era','ERA',2],['fip','FIP',2],['ip','投球局數（IP）',null,'','outs'],
    ['wl','勝敗',null,'','winPct','勝敗的 PR 依勝率計算'],['holds','中繼成功'],['saves','救援成功'],
    ['k9','K/9',2],['bb9','BB/9',2],['hr9','HR/9',2],['whip','WHIP',2],['gs','先發場次'],
    ['so','三振'],['walks','保送'],
  ];
  function scoutGroup(title,fields,scout,detail='') {
    return `<section class="scout-group"><div class="spread"><h3>${title}</h3>${detail?`<small>${detail}</small>`:''}</div>
      <dl class="scout-metrics">${fields.map(([key,name,digits,unit,rankKey=key,note])=>{
        const val=scout?.stats[key];
        const pr=val==null?null:scout?.pr[rankKey];
        let value=Number.isFinite(val)&&digits!=null?val.toFixed(digits):val;
        if (digits===3&&typeof value==='string') value=value.replace(/^0(?=\.)/,'');
        return `<div class="scout-metric ${U.prTone(pr)}" data-stat="${key}" ${note?`title="${esc(note)}"`:''}>
          <dt>${name}</dt><dd>${display(value)}${unit&&value!=null?`<span class="stat-unit">${esc(unit)}</span>`:''}</dd>
          <dd class="stat-pr">PR ${pr??'—'}</dd>
        </div>`;
      }).join('')}</dl></section>`;
  }
  function scoutPositions(p) {
    const hitter=p.hitter, historical=historicalSeason(p), played=hitter.scout?.positions??{};
    const positions=Object.entries(hitter.pos).map(([pos,row])=>[pos,historical?played[pos]??0:row.inn]);
    if(historical)positions.push(...Object.entries(played).filter(([pos])=>!hitter.pos[pos]));
    positions.sort(([a],[b])=>Number(b===hitter.main)-Number(a===hitter.main));
    if (hitter.main==='DH') positions.unshift(['DH',0]);
    return `<section class="scout-group">
      <div class="spread"><h3>守位適性</h3><small>${seasonYear(p)} 守備局數</small></div>
      <ul class="scout-positions">${positions.map(([position,inn])=>{
        const outs=Math.round(inn*3);
        const name=position==='DH'?'指定打擊':position===hitter.main?'主守位':hitter.pos[position]?'副守位':'歷史守位';
        return `<li><b>${esc(position)}</b><span>${name}</span>${position==='DH'?'':`<span>${outs?Math.floor(outs/3)+'.'+outs%3+' 局':'—'}</span>`}</li>`;
      }).join('')}</ul>
    </section>`;
  }
  function scoutSplits(p) {
    const hitter=p.hitter;
    const rows=[['L','對左投'],['R','對右投']].map(([side,label])=>[label,hitter.splits?.[side]?.pa??'—',...battingSplit(hitter,side)]);
    return `<section class="scout-group scout-splits">
      <div class="spread"><h3>左右投拆分</h3><small>${seasonYear(p)} 例行賽</small></div>
      ${table(['對戰','打席','wOBA','ISO','K%'],rows)}
    </section>`;
  }
  function scoutRelief(player) {
    const q=player.pitcher, record=q.reliefProfile;
    if (!record) return '';
    const label=q.role?q.role+' '+reliefLabel[q.role]:pitcherRole(player);
    return `<section class="scout-group">
      <div class="spread"><h3>牛棚定位 <span class="tag">${label}</span></h3>${q.role&&record.provisional?'<small>暫定</small>':''}</div>
      <p class="fact-line">${record.season?`${record.season} 例行賽 ${record.relief} 場後援 · ${record.cross} 場至少 4 個出局 · ${record.long} 場長局負荷`:'尚無 MLB 登板樣本'}</p>
    </section>`;
  }
  function scoutRating(player) {
    const base=data.source.appearanceRating;
    if (!base) return '';
    const standard={...base,cohorts:globalThis.MLB_BATTED?.appearanceCohorts??base.cohorts};
    if (!appearanceScores.has(player)) {
      const values=E.appearanceValues(player,standard);
      appearanceScores.set(player,Object.entries(values).map(([role,value])=>[role,E.appearanceScore(value,standard.cohorts[role])]));
    }
    const roleNames={H:'打擊',SP:'先發',RP:'後援'};
    return `<section class="scout-rating" aria-label="打席評分">
      <div class="scout-rating-line"><h3>打席評分</h3><dl>${appearanceScores.get(player).map(([role,score])=>
        `<div data-rating="${role}"><dt>${roleNames[role]}</dt><dd>${score}</dd></div>`).join('')}</dl></div>
      <details><summary>評分基準</summary>
        <p>在中性球場、壘上無人、滿體力與均衡戰術下，按 2026 左右對戰比例模擬打席。保送、觸身與各類安打依得分價值加權。打者看創造的價值，投手看壓低的價值。打者、先發與後援各自在完整球員池換算為 40–99 分。</p>
      </details>
    </section>`;
  }
  const signedRuns=value=>value>0?'+'+value.toFixed(1):value.toFixed(1);
  function overallRating(player,{showDetails=true,showOriginal=true}={}) {
    const entry=overall?.[player.id];
    if (!entry) return '';
    const roles={H:'野手',SP:'先發',RP:'後援'};
    const lines=Object.entries(roles).filter(([key])=>entry[key]);
    const h=entry.H;
    return `<section class="scout-rating overall-rating" aria-label="${showOriginal?'綜合評價與原版對照':'綜合評價'}">
      <div class="scout-rating-line"><h3>綜合評價</h3><dl>${lines.map(([key,label])=>
        `<div data-overall="${key}"><dt>${label}</dt><dd>${entry[key].score}</dd></div>`).join('')}
        ${showOriginal?`<div data-overall="original"><dt>原版</dt><dd>${entry.original?.ovr??'—'}</dd></div>`:''}</dl></div>
      ${showDetails?`<details><summary>分項與比較基準</summary>
        ${h?`<p>每 600 打席打擊 ${signedRuns(h.bat)} 分、跑壘 ${signedRuns(h.run)} 分。守備換算為每 1,200 局的防失分；守位調整依各守位主力的平均攻擊力，補償難守守位的打擊落差。</p>
          ${table(['守位','防失分','守位調整','綜合評價'],Object.entries(h.field).map(([pos,f])=>
            [pos+(pos===player.hitter.main?' 主守位':pos==='DH'?'':' 副守位暫估'),signedRuns(f.runs),signedRuns(positionalRuns?.[pos]??0),f.score]))}`:''}
        ${lines.filter(([key])=>key!=='H').map(([key,label])=>`<p>${label}每 12 天預估投 ${entry[key].ip} 局，相對角色基準防失分 ${signedRuns(entry[key].runs)}。</p>`).join('')}
        ${table(['角色','綜合 PR','原版同角色 PR'],lines.map(([key,label])=>[label,entry[key].pr,entry.original?.roles[key]?.pr??'—']))}
        <p>綜合評價只使用 2026 例行賽資料（比賽模擬另含 2025 擊球資料），與本地打席評分分別計算。百分位只與原版收錄的同角色球員比較（打者 317、先發 180、後援 170 人），再套用原版的換算曲線（第 50 百分位 68、第 80 百分位 80、第 90 百分位 86、第 97 百分位 93），所以原版收錄的球員與原版分數分布相同；比原版最弱的球員更弱者沿曲線底部的斜率往下延伸：原版收錄的球員和原版一樣最低 40 分，角色球員、傷停球員與新秀最低 20 分。原版綜合評價沿用原版球員池。</p>
      </details>`:''}
    </section>`;
  }
  function playerStats(p,{showOverallDetails=true,showAppearanceRating=true}={}) {
    const h=p.hitter, q=p.pitcher;
    const catcher=catchingMetrics.filter(([key])=>h?.scout?.stats[key]!=null);
    const group=q?.scout?.group;
    const legend=[['> 90',91],['> 75',76],['< 25',24],['< 10',9]];
    const year=seasonYear(p);
    const running=historicalSeason(p)?h?.scout?.running:[h?.sb,h?.xb];
    return `${overallRating(p,{showDetails:showOverallDetails})}${showAppearanceRating?scoutRating(p):''}<div class="scout-legend"><span>${year} MLB 例行賽${p.injured?' · 傷停球員':''}</span>${legend.map(([label,pr])=>
      `<span><i class="${U.prTone(pr)}" aria-hidden="true"></i>PR ${esc(label)}</span>`).join('')}</div>
      ${historicalSeason(p)&&!h?.scout&&!q?.scout?`<p class="meta-line">無 ${year} 年 MLB 例行賽紀錄</p>`:''}
      ${h?scoutPositions(p)+scoutGroup('打擊成績',hitMetrics,h.scout,'與 MLB 打者比較')+scoutSplits(p)+
        scoutGroup('擊球品質與跑速',contactMetrics,h.scout,'Baseball Savant')+
        scoutGroup('守備成績',[...fieldMetrics,...catcher],h.scout,'Baseball Savant / MLB')+
        `<p class="meta-line">盜壘跑分 <b>${display(running?.[0]?.toFixed(1))}</b>　額外進壘跑分 <b>${display(running?.[1]?.toFixed(1))}</b></p>`:''}
      ${q?scoutRelief(p)+scoutGroup('投球成績',pitchMetrics,q.scout,group==='SP'?'與先發投手比較':group==='RP'?'與後援投手比較':'')+
        scoutGroup('Statcast 投球',[['velo','直球均速',1,'mph','velo',fastName(q)],['xwoba','被 xwOBA',3]],q.scout,'Baseball Savant') :''}
      <details class="scout-pr-info"><summary>PR 比較基準</summary>
        <p>以全 MLB 的 ${year} 例行賽為基準。打擊與打者 xwOBA 使用至少 100 打席，投球使用至少 20 局。HardHit%、Barrel% 與初速使用至少 50 顆擊球，衝刺使用至少 10 次競速跑壘，守備使用至少 150 局。投手依先發與後援分組，直球再依球種比較。勝敗 PR 依勝率計算。缺少紀錄以「—」顯示。</p>
      </details>`;
  }
  const fastName=q=>({FF:'四縫線均速',SI:'伸卡均速',FC:'卡特均速'})[q?.fastType]||'速球均速';
  function draftRoster(team,i) {
    const slots=E.draftSlots(team);
    const editable=isHuman(i);
    const picked=draftPick?.seat===i?slots.find(row=>row.entry?.player.id===draftPick.id)?.entry:null;
    const groups=[['先發野手 / 指定打擊','hitters',slots.slice(0,9)],
      ['先發投手','starters',slots.slice(team.hitters,team.hitters+5)],
      ['牛棚','bullpen',slots.slice(team.hitters+5)],
      ['板凳名額','bench',slots.slice(9,team.hitters)]];
    const missing=slots.slice(0,9).filter(x=>!x.entry).map(x=>x.slot);
    return `<aside class="draft-roster team-shade-${i}" id="draft-roster-${i}" tabindex="-1">
      ${U.section(seatTag(i)+' '+esc(team.name),'',`<b class="ledger-count">${team.roster.length} / 26 席</b>`)}
      <div class="roster-bank"><div><small>剩餘預算</small><strong>$${team.bank}<sub>M</sub></strong></div>
        <div><small>出價上限</small><b>$${E.capBid(draft,i)}<sub>M</sub></b></div></div>
      ${editable?`<p class="roster-position-help" role="status">${picked?`已選 ${esc(picked.player.name)}。點目的位置移動或對調，點原位取消。`:'點已得標球員，再點一個名額移動或對調。'}</p>` : ''}
      ${draftPositionNotice?.seat===i?`<p class="roster-position-help warn" role="alert">${esc(draftPositionNotice.text)}</p>`:''}
      ${groups.map(([title,kind,entries])=>`<div class="roster-group">
        <div class="spread"><h3>${title}</h3><small>${entries.filter(x=>x.entry).length}/${entries.length} 已鎖定</small></div>
        <ul class="roster-slots slots-${kind}">${entries.map(({slot,index,entry},j)=>{
          const name=slot==='P'?'RP'+(j+1):slot==='SP'?'SP'+(j+1):slot;
          const content=`<span>${name}</span>${entry?`<b>${esc(entry.player.name)}</b><strong>$${entry.price}</strong>`:''}`;
          const pressed=!!entry&&picked===entry;
          return `<li class="${entry?'filled':'vacant'}" ${entry?`title="${esc(entry.player.name)}"`:''}>
            ${editable?`<button type="button" class="roster-slot" id="draft-slot-${i}-${index}"
              data-task="draft-position" data-seat="${i}" data-spot="${index}" aria-pressed="${pressed}"
              aria-label="${esc((slot==='BN'?'板凳 '+(j+1):name)+' '+(entry?.player.name??'空位'))}" ${!picked&&!entry?'disabled':''}>${content}</button>`
              :`<div class="roster-slot">${content}</div>`}</li>`;
        }).join('')}</ul>
      </div>`).join('')}
      <div class="roster-needs"><span>戰力缺口</span><b>${[...missing, ...groups.slice(1).map(([group,,entries])=>{const n=entries.filter(x=>!x.entry).length;return n?group+' '+n+' 席':'';}).filter(Boolean)].join(' · ')||'名冊已滿'}</b></div>
      ${i===1?`<div class="draft-log">${U.section('最近成交與流標紀錄')}${logList(draft.log.slice(0,12))}</div>`:''}
    </aside>`;
  }
  const lotTag=n=>'第 '+n+' 籤 / '+draft.lotMax+' 籤'+(n>draft.lotMax?' · 加開補位籤':'');
  function nominateCenter() {
    const i=draft.nominator, t=draft.teams[i], human=isHuman(i), max=E.capBid(draft,i), choices=E.nominationChoices(draft);
    const first=choices.find(c=>c.roles.length)?.player.id;
    return `<section class="center-lot nomination-view" data-nomination="${draft.number}:${i}" aria-labelledby="nomination-title">
      <header class="nomination-heading">
        <div><h2 id="nomination-title" tabindex="-1">三選一提名</h2><p>選一名球員，由提名方先開價。</p></div>
        <div class="nomination-turn"><b>${seatTag(i)} ${esc(t.name)}${human?' 提名中':' 正在評估'}</b><span class="lot-count">${lotTag(draft.number+1)}</span></div>
      </header>
      <div class="nomination-racks" aria-label="發牌及候選暫存">
        <div class="nomination-rack" data-deck><i aria-hidden="true"></i><span><strong>牌庫</strong><small data-deck-status>新候選從這裡發出</small></span></div>
        <div class="nomination-rack holding-rack" data-hold><i aria-hidden="true"></i><span><strong>候選暫存</strong><small data-hold-count>競標後更新</small></span></div>
        <button type="button" class="quiet replay-deal" data-task="replay-deal">重播發牌</button>
      </div>
      ${human?'<form id="nominate-form">':''}
      <div class="nominate-board" ${human?'role="group" aria-label="選擇提名球員"':''}>${choices.map((c,index)=>{
        const p=c.player, ok=c.roles.length>0;
        const h=p.hitter;
        const positions=h?Object.keys(h.pos).filter(pos=>pos!=='DH'):[];
        positions.sort((a,b)=>Number(b===h.main)-Number(a===h.main));
        const positionLabel=[h?(positions.length?positions.join(' / '):'DH'):'',p.pitcher?pitcherRole(p):''].filter(Boolean).join(' · ');
        return `<article class="nominate-card${ok?'':' is-disabled'}" data-player="${p.id}" data-source="${c.skipped?'hold':'deck'}">
          <label class="nominate-pick">${human?`<input type="radio" id="nominee-${p.id}" name="pick" value="${p.id}" ${p.id===first?'checked':''} ${ok?'':'disabled'} aria-describedby="nominee-status-${p.id}">`:''}
            <span class="nominee-folio" aria-hidden="true"><span>第 ${index+1} 張</span><span>${esc(p.team||'MLB')}</span></span>
            <b class="nominee-name" lang="en">${esc(p.name)}</b><span class="nominee-positions">${esc(positionLabel)}</span></label>
          <div class="nominee-rating">${overallRating(p,{showDetails:false,showOriginal:false})}</div>
          ${human&&c.roles.length>1?`<div class="nominee-roles">${U.segment('role-'+p.id,'得標後登錄名額',c.roles.map(k=>[k,k==='H'?'野手名額':'投手名額']),c.roles[0])}</div>`:''}
          <footer class="nominee-footer" id="nominee-status-${p.id}"><span>${c.skipped?'已保留 1 輪':'本輪新牌'}</span>
            ${ok?`<span class="pick-stamp${human?'':' spectated'}" aria-hidden="true"><span>選擇</span><strong>已選</strong></span>`:''}
            ${!ok?'<span>無可登錄名額</span>':''}</footer>
        </article>`;
      }).join('')}</div>
      ${human?`<div class="bid-console team-shade-${i}">
        <div class="bid-line"><div class="bid-entry"><label>開價金額 <span class="muted">（$1–$${max}M）</span><span class="number-input"><i>$</i><input type="number" name="amount" min="1" max="${max}" value="1" required><i>M</i></span></label>
          <div class="bid-increments" aria-label="快速加價">${[1,5,10].map(n=>button('bump','+$'+n,{cls:'small',extra:'data-add="'+n+'"',disabled:n>max})).join('')}</div></div></div>
        <div class="bid-buttons">${button('skip-nomination',`跳過（剩 ${draft.skipsRemaining[i]} 次）`,{disabled:!E.canSkipNomination(draft)})}<button id="nomination-submit" class="primary" type="submit" ${first==null?'disabled':''}>提名並開價</button></div>
      </div></form>`:`<div class="bid-console team-shade-${i}"><p class="fact-line">等待電腦提名</p></div>`}
      <details class="nomination-rules"><summary>候選牌與跳過規則</summary><p>提名後，未選的牌先暫存。連續兩輪未獲提名就放回牌底。跳過會消耗 1 籤，將牌面上的牌全部放到牌底，並為下一位提名者重抽。</p></details>
      ${notice()}
    </section>`;
  }
  function draftView() {
    if (draft.phase==='nominate') return draftShell(nominateCenter());
    const p=draft.lot, i=draft.turn, t=draft.teams[i], human=isHuman(i), max=E.capBid(draft,i), forced=E.mustBid(draft);
    const hands=[battingHand(p),p.pitcher&&(p.pitcher.hand==='L'?'左投':'右投')].filter(Boolean);
    return draftShell(`<section class="center-lot${draft.mode==='board'?' nominated-auction':''}">
          <header class="scout-head">
            <div><div class="scout-tags"><b class="tag lot-count">${lotTag(draft.number)}</b>${draft.mode==='board'?'<span class="tag">'+esc(draft.teams[draft.nominator].name)+' 提名</span>':''}${p.provisional?' <span class="tag caution-tag">暫定能力 · 小樣本</span>':''}</div>
            <h2 id="auction-player" tabindex="-1">${esc(p.name)}</h2><p>${[rolename(p),...hands,p.team||'MLB',p.age&&p.age+' 歲'].filter(Boolean).map(esc).join(' · ')}</p></div>
            <div class="bid-current"><span>目前競標價</span><strong>$${draft.price}<sub>M</sub></strong><span>${draft.leader!=null?esc(draft.teams[draft.leader].name)+' 領先':'尚無人出價'}</span></div>
          </header>
          <div class="scout-stats">${playerStats(p,{showOverallDetails:draft.mode!=='board',showAppearanceRating:false})}</div>
          <div class="bid-console team-shade-${i}">
            <div class="bid-summary"><b class="turn-status">${seatTag(i)} ${esc(t.name)}${human?' 出價中':' 正在評估'}</b><span>出價上限 <strong>$${max}</strong></span></div>
            ${human?`<form id="bid-form">
              <div class="bid-line">
                ${draft.options[i].length>1?U.segment('role','得標後登錄名額',draft.options[i].map(k=>[k,k==='H'?'野手名額':'投手名額']),draft.options[i][0]):''}
                <div class="bid-entry"><label>設定出價金額 <span class="muted">（最低 $${draft.price+1}）</span><span class="number-input"><i>$</i><input type="number" name="amount" min="${draft.price+1}" max="${max}" value="${draft.price+1}" required><i>M</i></span></label>
                <div class="bid-increments" aria-label="快速加價">${[1,5,10].map(n=>button('bump','+$'+n,{cls:'small',extra:'data-add="'+n+'"',disabled:draft.price+n>max})).join('')}</div></div>
              </div>
              <div class="bid-buttons">${button('pass','放棄出價',{disabled:forced})}<button class="primary" type="submit">${U.icon('draft')} 確定加價出價</button></div>
            </form>`:'<p class="fact-line">等待電腦出價</p>'}
            <p class="fact-line">${draft.mode==='board'?'提名方已先開價；對方放棄就由領先者得標。':'對方放棄時由領先者得標。雙方都放棄則流標，仍有隊伍用得上的球員會放回牌堆底部。'}${forced?' 已超過籤數上限，這名球員補得了你的缺額，不能放棄開價。':''}</p>
            ${notice()}
          </div>
          ${draft.mode==='board'&&draft.board.length?`<div class="board-rest"><h3 class="eyeline">暫存候選</h3><ul>${draft.board.map(({player})=>`<li><b>${esc(player.name)}</b> · ${esc(player.team||'MLB')} · ${esc(rolename(player))}</li>`).join('')}</ul></div>`:''}
        </section>`);
  }
  function draftShell(center) {
    const nomination=draft.mode==='board'&&draft.phase==='nominate';
    const home=draftRoster(draft.teams[0],0);
    return `<h1 class="sr-only">球員競標</h1>
      <div class="draft-bank-summary" aria-label="兩隊預算與名額">${draft.teams.map((team,j)=>`<a href="#draft-roster-${j}" class="team-shade-${j}"><span>${seatTag(j)} ${esc(team.name)}</span><b>$${team.bank}</b><small>剩 ${26-team.roster.length} 個名額 · ${isHuman(j)?'調整名冊':'查看名冊'}</small></a>`).join('')}</div>
      <div class="draft-layout">
        ${nomination?center+home:home+center}
        ${draftRoster(draft.teams[1],1)}
      </div>
      <div class="footer">${button('restart','回開賽設定',{cls:'quiet'})}<span>${settings.mode==='two'?'同機雙人':'單人對電腦'}</span></div>`;
  }
  const logList=list=>list.length?`<ol class="log">${list.map(x=>'<li>'+esc(x)+'</li>').join('')}</ol>`:'<p class="empty">尚無紀錄</p>';
  function enterTrade() {
    teams=draft.teams;
    draftPick=null;draftPositionNotice=null;
    trade={lists:[[],[]],limit:[3,3],from:0,pending:false,log:[]};
    tradeFilters=['all','all'];
    phase='trade';
  }
  function tradeRoster(team,i) {
    const groups=[['all','全部',team.roster.length],['H','野手',E.teamPlayers(team,'H').length],['P','投手',E.teamPlayers(team,'P').length]];
    const list=team.roster.filter(r=>tradeFilters[i]==='all'||tradeFilters[i]===r.role);
    return `<section class="trade-roster panel team-shade-${i}">
      ${U.section(seatTag(i)+' '+esc(team.name)+' · 陣容名冊')}
      <div class="trade-filters">${groups.map(([key,title,count])=>button('trade-filter',title+' ('+count+')',{cls:'small',extra:`data-seat="${i}" data-kind="${key}" aria-pressed="${key===tradeFilters[i]}"`})).join('')}</div>
      <div class="trade-scroll"><table><thead><tr><th scope="col">球員</th><th scope="col">位置</th><th scope="col">身價</th></tr></thead><tbody>
      ${list.map(({player,role,price})=>{
        const id='trade-player-'+i+'-'+player.id, selected=trade.lists[i].includes(player.id);
        return `<tr class="${selected?'selected':''}"><th scope="row"><label class="trade-choice" for="${id}"><input type="checkbox" id="${id}" value="${player.id}" data-trade-seat="${i}" ${selected?'checked':''} ${trade.pending?'disabled':''}><span>${esc(player.name)}</span></label></th>
        <td>${esc(role==='H'?player.hitter.main:rolename(player))}</td><td>$${price}</td></tr>`;
      }).join('')}</tbody></table></div>
    </section>`;
  }
  function tradeView() {
    const selected=teams.map((t,i)=>t.roster.filter(r=>trade.lists[i].includes(r.player.id)));
    const totals=selected.map(rows=>rows.reduce((n,r)=>n+r.price,0));
    const equal=selected[0].length===selected[1].length&&selected[0].length>0&&selected[0].length<=3;
    const legal=E.legalTrade(teams,trade.lists);
    const projected=teams.map((t,i)=>{
      const roster=t.roster.filter(r=>!trade.lists[i].includes(r.player.id)).concat(selected[1-i]);
      const hitters=roster.filter(r=>r.role==='H').length;
      return [hitters,roster.length-hitters];
    });
    const offerSummary=selected.map((rows,i)=>esc(teamName(i))+' '+rows.map(r=>esc(r.player.name)).join('、')).join(' ⇄ ');
    return heading('球員交易 · 陣容協商櫃檯','雙方同意方可成交。每隊有 3 次提案，成交後須維持合法的 26 人名單。',button('series-start','跳過交易，進入賽前調度'))+`
      <div class="trade-mode panel">
        ${settings.mode==='two'?U.segment('trade-from','主動提案隊伍',teams.map((t,i)=>[i,t.name+'（剩餘 '+trade.limit[i]+' 次）']),trade.from,{disabled:trade.pending}):`<b>${seatTag(0)} ${esc(teamName(0))} · 剩餘 ${trade.limit[0]} 次提案</b>`}
        <span class="eyeline">${settings.mode==='two'?'同機雙人輪流審核':'電腦審核'}</span>
      </div>
      ${trade.pending?`<section class="trade-review" aria-label="待審核提案">
        <div>${U.icon('trade')} <b>${esc(teamName(1-trade.from))} 審核中</b><p>${offerSummary}</p></div>
        <div class="action">${button('trade-reject','婉拒此提案',{cls:'danger'})}${button('trade-accept','確認接受交易',{cls:'primary'})}</div>
      </section>`:''}
      <div class="trade-layout">${tradeRoster(teams[0],0)}
      <section class="trade-basket panel">
        ${U.section('即時談判籌碼籃','',`<b class="ledger-count">${selected[0].length} ⇄ ${selected[1].length}</b>`)}
        <div class="trade-basket-teams">${selected.map((rows,i)=>`<div class="team-shade-${i}"><h3>${seatTag(i)} 送出 ${rows.length} 名 <strong>$${totals[i]}</strong></h3>
          ${rows.length?`<ul>${rows.map(r=>`<li>${esc(r.player.name)}<small>${esc(rolename(r.player))} · $${r.price}</small></li>`).join('')}</ul>`:'<p class="empty">從名冊選球員</p>'}</div>`).join('')}</div>
        <div class="trade-delta"><span>身價差額</span><b>${totals[0]===totals[1]?'$0':(totals[0]>totals[1]?'A':'B')+' 隊送出多 $'+Math.abs(totals[0]-totals[1])}</b></div>
        ${U.section('名單合法性稽核')}
        <div class="trade-rules"><span class="${equal?'ok':''}">互換人數對等 · 每隊 1–3 名</span><span class="${legal?'ok':''}">兩隊名單、守位及先發／後援適性</span></div>
        <div class="trade-impact"><h3>${U.icon('trade')} 交易影響 <span lang="en">ROSTER IMPACT</span></h3>
          <div>${projected.map(([hitters,pitchers],i)=>`<p>${seatTag(i)} ${esc(teamName(i))}<b>${hitters} 野手 / ${pitchers} 投手</b></p>`).join('')}</div>
        </div>
        <div class="trade-basket-actions">${button('trade-clear','清除重選',{disabled:trade.pending})}
          ${button('trade-offer','正式送出交易提案',{cls:'primary',disabled:trade.pending||trade.limit[trade.from]===0})}</div>
        ${notice()}
      </section>
      ${tradeRoster(teams[1],1)}</div>
      <div class="trade-footer panel"><div>${U.section('協商交易紀錄','Recent Transaction Ledger')}${logList(trade.log)}</div>
        ${button('series-start','完成交易，進入賽前調度',{cls:'primary'})}</div>
      <div class="footer">${button('restart','回開賽設定',{cls:'quiet'})}</div>`;
  }
  function enterSeries() {
    series={schedule:E.gameSchedule(settings.format,Math.random()<.5?0:1),history:{},games:[],wins:[0,0],raining:false,postponement:null};
    plannedTeam=0;
    prepareLineup();
  }
  function prepareLineup() {
    orderPick=null;
    const day=series.schedule.days[series.games.length];
    sets=teams.map((t,i)=>{
      const old=sets?.[i];
      const draftStarter=!old?t.slotLocks?.get(t.hitters):null;
      const slots=new Map(E.draftSlots(t).filter(row=>row.entry&&(row.slot==='SP'||row.slot==='P')).map(row=>[row.entry.player.id,row.slot==='SP'?'SP':'RP']));
      const pitchers=E.teamPlayers(t,'P');
      const slotOf=p=>slots.get(p.id)??E.bullpenPlan({},p).slot;
      const rotationIds=new Set(pitchers.filter(p=>slotOf(p)==='SP').map(p=>p.id));
      const sp=draftStarter??E.recommendStarter(t,series.history,day,rotationIds);
      const relievers=pitchers.filter(p=>slotOf(p)==='RP'&&p.id!==sp).sort((a,b)=>compareArms(a,b,'RP'));
      const winGroup=relievers.slice(1,3), lossGroup=relievers.slice(3).slice(-2);
      const bullpen=Object.fromEntries(pitchers.map(p=>{
        const slot=slotOf(p);
        const group=winGroup.includes(p)?'win':lossGroup.includes(p)?'loss':'setup';
        return [p.id,{slot,ready:slot==='RP',group:old?.bullpen?.[p.id]?.group??group}];
      }));
      const closer=old?.closer===0?0:old?.closer!==sp&&bullpen[old?.closer]?.ready?old.closer:relievers[0]?.id??null;
      return {lineup:old?.lineup||E.defaultLineup(t,true),sp,bulk:null,closer,bullpen,
        bat:old?.bat||'balanced',pitch:old?.pitch||'balanced',run:old?.run||0,detail:old?.detail||false,
        wind:old?.wind||0,roof:old?.roof??false};
    });
    series.postponement=null;
    series.raining=E.rollRain(parkBy(teams[series.schedule.home[series.games.length]].park));
    phase='lineup';
  }
  function playScheduledGame() {
    const index=series.games.length, {days,home}=series.schedule;
    const host=home[index], day=days[index], park=parkBy(teams[host].park);
    if (E.isRainout(park,sets[host].roof,series.raining)) {
      series.schedule=E.postponeGame(series.schedule,index);
      series.postponement={from:day,to:series.schedule.days[index]};
      series.raining=E.rollRain(park);
      return;
    }
    sets[host].roof=E.parkRoofClosed(park,sets[host].roof);
    game=E.startGame(teams,sets,day,host,park,series.history);
    if (settings.format==='bo7') game.seriesContext={schedule:series.schedule,index,wins:[...series.wins]};
    inspected=null;phase='game';pitchPrompt=null;
  }
  const runOptions=[[-1,'保守'],[0,'一般'],[1,'積極']];
  function tactics(i,disabled=false,keys=['bat','pitch','run'],group='') {
    const choices={bat:control.bat,pitch:control.pitch};
    const names={bat:'打擊傾向',pitch:'投球策略',run:'跑壘侵略性'};
    return `<div class="tactical-options">${keys.map(k=>U.segment('tactics-'+i+'-'+k+group,names[k],k==='run'?runOptions:Object.entries(choices[k]),sets[i][k],{attributes:`data-plan="${i}" data-key="${k}"`,disabled})).join('')}</div>`;
  }
  function pitcherStamina(player,percent) {
    return `<span class="pitcher-stamina"><progress max="100" value="${percent}" aria-label="${esc(player.name)} 體力"></progress><b>${percent}%</b></span>`;
  }
  function rotationChoices(pitchers,i,starter,fresh) {
    return `<div class="rotation-list">${pitchers.map(player=>{
      const id='starter-'+i+'-'+player.id;
      return `<div class="rotation-row">
        <label for="${id}" class="rotation-pick"><input id="${id}" type="radio" name="starter-${i}" value="${player.id}" data-plan="${i}" data-key="sp" ${player.id===starter?'checked':''}><span>${esc(player.name)}${seasonSuffix(player)}</span></label>
        <span class="rotation-stat">${pitcherStats(player,'SP').map(([name,value,unit])=>`<span>${esc(name)} ${display(value)}${unit&&value!=null?' '+esc(unit):''}</span>`).join('')}</span>
        ${pitcherStamina(player,fresh(player))}
      </div>`;
    }).join('')}</div>`;
  }
  const rateText=n=>n==null||n===''||!Number.isFinite(+n)?'—':decimal(+n);
  const mainPosition=h=>`主守 ${h.main}`;
  const positionSummary=h=>`${mainPosition(h)} · 副守 ${secondaryPositions(h).join(' / ')||'—'}`;
  const playerOverall=(p,pos)=>overall?.[p.id]?.H?.field?.[pos]?.score??overall?.[p.id]?.H?.score;
  const armOverall=(p,role)=>overall?.[p.id]?.[role]?.score??overall?.[p.id]?.SP?.score??overall?.[p.id]?.RP?.score;
  const compareArms=(a,b,roleA,roleB=roleA)=>(armOverall(b,roleB)??-1)-(armOverall(a,roleA)??-1)||a.id-b.id;
  const pitcherStatLabels=['綜合評分','K%','BB%','速球均速','ERA'];
  function seasonPitchingRates(p) {
    const s=p.pitcher.season;
    if(s?.bf>0)return [s.so,s.walks].map(value=>Number.isFinite(value)?value/s.bf:null);
    return historicalSeason(p)?[null,null]:book.pitchingRates(p.id);
  }
  function pitcherStats(p,role) {
    const [k,bb]=seasonPitchingRates(p), q=p.pitcher;
    const values=[armOverall(p,role),pct(k),pct(bb),q.velo,q.season?.era];
    return pitcherStatLabels.map((label,i)=>[label,values[i],i===3?'mph':null]);
  }
  const seasonRates=p=>[rateText(p.hitter.season?.ops),rateText(p.hitter.scout?.stats?.xwoba)];
  const seriesRates=row=>[rateText(book.ops(row)),rateText(book.expected(row))];
  const ratePair=values=>`<span class="stat-pair"><span>${values[0]}</span><span>${values[1]}</span></span>`;
  const seasonRatePair=p=>`${ratePair(seasonRates(p))}${historicalSeason(p)?`<small class="historical-season">${seasonYear(p)}</small>`:''}`;
  function lineupView() {
    const index=series.games.length, day=series.schedule.days[index], home=series.schedule.home[index];
    const park=parkBy(teams[home].park), i=plannedTeam, t=teams[i], set=sets[i], editable=isHuman(i);
    const daysOff=index?day-series.schedule.days[index-1]-1:day;
    const roofClosed=E.parkRoofClosed(park,sets[home].roof);
    const rainout=E.isRainout(park,sets[home].roof,series.raining);
    const postponed=series.postponement;
    const weather=park.roof==='Dome'?'室內球場':series.raining?(roofClosed?'下雨 · 屋頂關閉，可開打':'下雨 · 開放球場，須延賽'):'無雨';
    const P=E.teamPlayers(t,'P'), H=E.teamPlayers(t,'H');
    const byId=new Map([...P,...H].map(p=>[p.id,p]));
    const fresh=p=>Math.round(E.fresh(p,series.history,day));
    const starter=byId.get(set.sp), opponent=E.teamPlayers(teams[1-i],'P').find(p=>p.id===sets[1-i].sp);
    const secondChoices=P.filter(p=>p.id!==set.sp&&E.canBeSecondStarter(p));
    const second=secondChoices.find(p=>p.id===set.bulk);
    const lineupPlayers=set.lineup.map(row=>byId.get(row.id));
    const bench=H.filter(p=>!lineupPlayers.includes(p));
    const candidate=p=>[p.id,p.name+' · '+positionSummary(p.hitter)];
    const batting=book.aggregate(series.games,'bat',i);
    const statsHead=(a,b)=>`<th scope="col" class="stat-period">${a}<small>${b}</small></th>`;
    const statKeys='OPS / xwOBA';
    const inRotation=p=>E.bullpenPlan(set,p).slot==='SP';
    const reserves=P.filter(p=>!inRotation(p));
    const limit=p=>E.capacity(p,series.history,day,p.id===set.sp?(second?'opener':true):p===second?'bulk':false);
    const resting=(p,plan)=>plan.slot==='SP'&&!plan.ready&&p!==second;
    const availableArms=P.filter(p=>p.id!==set.sp).sort((a,b)=>{
      const aPlan=E.bullpenPlan(set,a), bPlan=E.bullpenPlan(set,b);
      return Number(resting(a,aPlan))-Number(resting(b,bPlan))||compareArms(a,b,aPlan.slot,bPlan.slot);
    });
    const readyArms=availableArms.filter(p=>p===second||E.bullpenPlan(set,p).ready);
    const closerArms=readyArms.filter(p=>p!==second);
    const bullpen=`<section class="panel bullpen-panel bullpen-plan team-shade-${i}" aria-labelledby="bullpen-plan-title">
        <div class="bullpen-plan-heading"><div><h2 id="bullpen-plan-title">本場牛棚待命</h2><p>後援預設待命，其餘先發可手動加入。例行賽數據預設採 2026 年，傷停球員標示最近出賽季。</p></div><strong>${readyArms.length} 人待命</strong></div>
        <div class="bullpen-plan-meta"><span>本場先發 <b>${esc(starter.name)}</b> <a href="#scheduled-starter">調整先發</a></span>${editable?`<label class="bullpen-closer">第 9 局關門人選<select id="closer-${i}" data-plan="${i}" data-key="closer">${options([[0,'依情境自動調度'],...closerArms.map(p=>[p.id,p.name])],set.closer||0)}</select></label>`:''}</div>
        <p class="bullpen-help bullpen-scroll-hint">橫向滑動查看評分與投手數據</p>
        <div class="wide-table bullpen-scroll" id="bullpen-scroll-${i}" tabindex="0" role="region" aria-label="牛棚待命、角色、體力及數據"><table>
          <caption class="sr-only">投手例行賽數據，傷停球員另標資料年份</caption>
          <thead><tr><th scope="col">投手</th><th scope="col">本場待命</th><th scope="col">牛棚角色</th><th scope="col">體力</th>${pitcherStatLabels.map(label=>`<th scope="col">${label}</th>`).join('')}<th scope="col">預估負荷</th></tr></thead>
          <tbody>${availableArms.map(p=>{
            const plan=E.bullpenPlan(set,p), planned=p===second, ready=planned||plan.ready;
            const attrs=`data-bullpen-seat="${i}" data-bullpen-player="${p.id}"`;
            const actualRole=E.bullpenRole(p);
            return `<tr data-pitcher="${p.id}" data-slot="${plan.slot}" data-ready="${ready}">
              <th scope="row">${esc(p.name)}<small>${plan.slot}${actualRole?' · '+esc(actualRole):''}${seasonSuffix(p)}</small></th>
              <td>${editable&&!planned?`<label class="bullpen-ready"><input type="checkbox" id="bullpen-ready-${i}-${p.id}" ${attrs} ${ready?'checked':''} aria-label="${esc(p.name)} 本場牛棚待命"><span>${ready?'待命':'休息'}</span></label>`:`<span class="bullpen-state">${planned?'二先發':ready?'待命':'休息'}</span>`}</td>
              <td>${planned?'已排二先發':p.id===set.closer?'<strong class="bullpen-finisher">終結者</strong>':editable?`<select id="bullpen-group-${i}-${p.id}" class="bullpen-group" ${attrs} aria-label="${esc(p.name)} 牛棚角色" ${ready?'':'disabled'}>${options(Object.entries(E.bullpenGroups),plan.group)}</select>`:ready?E.bullpenGroups[plan.group]:'—'}</td>
              <td>${pitcherStamina(p,fresh(p))}</td>${pitcherStats(p,plan.slot).map(([,value,unit])=>`<td>${display(value)}${unit&&value!=null?' '+esc(unit):''}</td>`).join('')}<td>${limit(p)} 球</td></tr>`;
          }).join('')}</tbody>
        </table></div><p class="bullpen-help">電腦會依比分和局數參考分組。手動換投可選任一位尚未登板的待命投手。分組保留到下一戰，每場重新設定待命。</p>
      </section>`;
    return `<div class="lineup-context"><b>${seatTag(i)} ${i===home?'主隊':'客隊'}</b><span>第 ${gameNo()} 戰 · ${format[settings.format]} · ${esc(park.name)} · 休息 ${daysOff} 天</span><strong>GAME ${gameNo()} <small>系列賽 ${series.wins.join('–')}</small></strong></div>`+
      heading('賽前調度',series.games.length?`系列統計已計入 ${series.games.length} 場完賽。未上場或未生成數據以「—」顯示。`:'確認先發打序、守位與投手。第一戰前尚無系列賽成績。',`<div class="team-tabs" aria-label="查看球隊調度">${teams.map((team,seat)=>button('plan-team',team.name,{cls:`team-shade-${seat}`,extra:`data-seat="${seat}" aria-pressed="${i===seat}"`})).join('')}</div>`)+
      (postponed?`<p class="warn" role="status">第 ${gameNo()} 戰因雨由賽程第 ${postponed.from+1} 天改到第 ${postponed.to+1} 天。投手體力已按補賽日期更新。</p>`:'')+
      `<details class="panel series-calendar" ${postponed?'open':''}><summary>系列賽賽程</summary>
        ${table(['場次','賽程日','主隊','球場'],series.schedule.days.map((d,j)=>{
          const host=series.schedule.home[j];
          return [`第 ${j+1} 戰`,`第 ${d+1} 天`,teamName(host),parkBy(teams[host].park).name];
        }))}
      </details>
      <div class="lineup-layout team-shade-${i}">
        <div class="lineup-bats">
          <section class="panel lineup-sheet">
            ${U.section('先發 9 人打序名冊','Official Batting Order',`<small>對手先發 ${esc(opponent?.name??'—')}</small>`)}
            ${editable?`<div class="lineup-instructions"><p class="${orderPick==null?'':'has-selection'}" role="status">${orderPick==null?'點兩個棒次號碼交換打序。選單可換上板凳，或和打線上的球員交換守位。':`已選第 ${orderPick+1} 棒。點另一個號碼交換，點同一個取消。`}</p></div>`:''}
            <div class="wide-table lineup-scroll" id="lineup-scroll-${i}" tabindex="0" aria-label="打序、守位、例行賽及系列賽累積"><table class="managed-order expanded-order"><thead><tr>
              ${['棒次','現守','球員與守位','綜合'].map(label=>`<th scope="col">${label}</th>`).join('')}
              ${statsHead('例行賽',statKeys)}${statsHead('系列賽累積',statKeys)}<th scope="col">打擊側</th>
              ${['對右投','對左投'].map(label=>`<th scope="col" class="lineup-split-heading">${label}<small class="lineup-split"><span>wOBA</span> <span>ISO</span> <span>K%</span></small></th>`).join('')}<th scope="col">守位狀態</th></tr></thead>
            <tbody>${set.lineup.map((row,j)=>{
              const p=lineupPlayers[j], h=p.hitter, active=orderPick===j;
              const position=row.pos===h.main?'主守位':row.pos==='DH'?'指定打擊':h.pos[row.pos]?'副守位':null;
              return `<tr class="${active?'is-picked':''}"><td>${editable?button('order',String(j+1),{cls:'order-pick',extra:`id="order-${i}-${j}" data-spot="${j}" aria-label="第 ${j+1} 棒" aria-pressed="${active}"`}):j+1}</td><td class="position-cell">${row.pos}</td><th scope="row">
                ${editable?`<select id="lineup-player-${i}-${j}" aria-label="${esc(t.name)} 第 ${j+1} 棒球員" data-lineup="${i}" data-spot="${j}">
                  ${options([[p.id,p.name]],row.id)}
                  <optgroup label="打線球員 · 互換守位">${options(lineupPlayers.filter(other=>other!==p).map(candidate),row.id)}</optgroup>
                  <optgroup label="板凳球員 · 換上場">${options(bench.map(candidate),row.id)}</optgroup>
                </select>`:esc(p.name)}<small class="lineup-secondary">${esc(positionSummary(h))}</small></th>
                <td class="lineup-overall" title="現排守位評價；缺值時顯示球員整體評價">${display(playerOverall(p,row.pos))}</td><td>${seasonRatePair(p)}</td><td>${ratePair(seriesRates(batting.get(p.id)))}</td><td>${h.side}</td>
                ${['R','L'].map(side=>`<td><span class="lineup-split" data-vs="${side}">${battingSplit(h,side).map(value=>`<span>${value}</span>`).join('')}</span></td>`).join('')}
                <td>${position||'<span class="tag caution-tag">非熟悉守位</span>'}</td></tr>`;
            }).join('')}</tbody></table></div>
          </section>
        </div>
        <div class="lineup-arms stack">
          <section class="panel starter-card" id="scheduled-starter">${U.section('先發登板','Starting Pitcher',`<small>${second?'開局投手模式':editable?'自選先發':'電腦調度'}</small>`)}
            <div class="starter-overview"><div><h3>${esc(starter.name)}</h3>
              <p class="muted">${starter.pitcher.hand==='L'?'左投':'右投'} · ${second?'開局投手':pitcherRole(starter)} · 預估 ${limit(starter)} 球${seasonSuffix(starter)}</p></div>
              ${pitcherStamina(starter,fresh(starter))}</div>
            ${metrics(pitcherStats(starter,'SP'))}
            ${editable?`<fieldset class="starter-picker"><legend>選擇本場先發投手</legend>
              ${rotationChoices(P.filter(inRotation),i,set.sp,fresh)}
              ${reserves.length?`<details id="starter-options-${i}" ${inRotation(starter)?'':'open'}>
                <summary>其他可選投手（${reserves.length} 人）</summary>${rotationChoices(reserves,i,set.sp,fresh)}
              </details>`:''}
            </fieldset>
            <div class="starter-plan">
              <label>開局投手與二先發<select id="second-starter-${i}" data-plan="${i}" data-key="bulk">
                ${options([[0,'一般先發'],...secondChoices.map(p=>[p.id,p.name+' · '+(p.pitcher.role==='LRP'?'LRP':'SP 可轉 LRP')])],second?.id||0)}
              </select></label>
              ${second?`<p class="fact-line"><b>${esc(second.name)}</b> 將在第 2 局守備時接手，預估 ${limit(second)} 球。首局也可提早手動換投。</p>`:`<p class="fact-line">${secondChoices.length?'選擇二先發後，目前選中的先發負責開局。':'目前沒有另一名具長後援適性的投手。'}</p>`}
            </div>`:''}
          </section>
        </div>
      </div>
      ${bullpen}
      <div class="lineup-layout team-shade-${i}">
        <section class="panel lineup-bench">${U.section('可替換板凳野手','Bench Reserves',`<small>${bench.length} 席可用</small>`)}
          <div class="wide-table reserve-table" tabindex="0" aria-label="板凳守位與數據"><table><thead><tr><th scope="col">球員與守位</th><th scope="col">主守綜合</th>${statsHead('例行賽',statKeys)}${statsHead('系列賽累積',statKeys)}</tr></thead>
          <tbody>${bench.map(p=>`<tr><th scope="row">${esc(p.name)}<small class="lineup-secondary">${esc(positionSummary(p.hitter))}</small></th><td class="lineup-overall">${display(playerOverall(p,p.hitter.main))}</td><td>${seasonRatePair(p)}</td><td>${ratePair(seriesRates(batting.get(p.id)))}</td></tr>`).join('')}</tbody></table></div>
        </section>
        <div class="lineup-arms stack">
          <section class="panel lineup-tactics">${U.section('整體作戰方針','Tactical Disposition')}${tactics(i,!editable)}</section>
          <section class="panel opponent">${U.section('對手先發情報','Opponent Intel')}
            <div class="spread"><h3>${esc(opponent?.name??'—')}</h3>${opponent?`<span>${opponent.pitcher.hand==='L'?'左投':'右投'} · ${fresh(opponent)}% 體力${seasonSuffix(opponent)}</span>`:''}</div>
            ${opponent?metrics(pitcherStats(opponent,'SP')):''}
            <div class="park-conditions">
              <div class="spread"><strong>${esc(park.name)}</strong><span>${parkFactors(park)}</span></div>
              <p class="fact-line">天氣 ${weather}</p>
              <div class="team-settings">
                <label>風力情境<select data-plan="${home}" data-key="wind">${options([[0,'球場常態'],[-7,'較強逆風'],[7,'較強順風']],sets[home].wind)}</select></label>
                <label>屋頂<select data-plan="${home}" data-key="roof" ${park.roof==='Retractable'?'':'disabled'}>${options([[0,'開放'],[1,'關閉']],Number(roofClosed))}</select></label>
              </div>
              <p class="fact-line">球場牆高來源 ${esc(park.sources.wall)} · 風況依 ${park.sources.weather} 場紀錄估計</p>
            </div>
          </section>
        </div>
      </div>
      <div class="footer lineup-footer"><span>當天用球會反映到後續場次的調度。</span><div class="action">
        ${button('reset-order','重設預設打序',{disabled:!editable})}${button('first-pitch',rainout?'因雨延賽，更新賽程':'確認調度，開打第 '+gameNo()+' 戰',{cls:'primary'})}</div></div>`;
  }
  function scoreboard(g,strip='',context='') {
    const order=[1-g.home,g.home], count=Math.max(9,g.inning);
    const innings=Array.from({length:count},(_,j)=>j+1);
    const now=j=>!g.done&&g.inning===j?'now':'';
    return `<div class="scoreboard">${context}
    <div class="score-scroll" tabindex="0" aria-label="逐局比分"><table><thead><tr><th scope="col">球隊</th>${innings.map(j=>`<th class="${now(j)}" scope="col">${j}</th>`).join('')}<th scope="col">R</th><th scope="col">H</th><th scope="col">E</th></tr></thead><tbody>
    ${order.map(i=>`<tr class="team-shade-${i}${!g.done&&E.offense(g)===i?' batting':''}"><th scope="row">${seatTag(i)} ${esc(teamName(i))}</th>${innings.map(j=>`<td class="${now(j)}">${g.box[i][j-1]??'–'}</td>`).join('')}<td class="big">${g.scores[i]}</td><td>${g.hits[i]}</td><td>${g.errors[i]}</td></tr>`).join('')}
    </tbody></table></div>${strip}</div>`;
  }
  function selectAction(task,caption,list,attrs='',disabled=false) {
    return `<div class="control-grid"><label>${caption}<select id="${task}-choice" ${disabled?'disabled':''}>${options(list,list[0]?.[0])}</select></label>${button(task,'確定',{cls:'small',extra:attrs,disabled:disabled||!list.length})}</div>`;
  }
  function benchDetails(task,player) {
    const score=playerOverall(player);
    const overallStat=`<span>綜合評分 <b>${display(score)}</b></span>`;
    if (task==='pinch-run') {
      const speed=player.hitter.overrides?.speed??player.hitter.speed;
      return `${overallStat}<span>衝刺速度 <b>${Number.isFinite(speed)?speed.toFixed(1)+' ft/s':'—'}</b></span>`;
    }
    const {xwoba,k,bb}=E.battingMatchup(game,player);
    return `${overallStat}<span>預估 xwOBA <b>${decimal(xwoba)}</b></span><span>K% <b>${pct(k)}</b></span><span>BB% <b>${pct(bb)}</b></span>`;
  }
  function benchPicker(task,caption,players,disabled) {
    const id=task+'-choice';
    const prior=Number(document.getElementById(id)?.value);
    const current=players.find(p=>p.id===prior)??players[0];
    const list=players.map(p=>[p.id,p.name+' · '+p.hitter.main]);
    return `<div class="bench-picker">
      <div class="control-grid"><label>${caption}<select id="${id}" data-bench-picker="${task}" aria-describedby="${id}-stats" ${disabled?'disabled':''}>${options(list,current.id)}</select></label>
      ${button(task,caption==='代打'?'確定代打':'確定代跑',{cls:'small',disabled})}</div>
      <div id="${id}-stats" class="bench-option-stats" aria-live="polite" aria-atomic="true">${benchDetails(task,current)}</div>
    </div>`;
  }
  const pitchProgress=arm=>Math.min(100,Math.round(arm.pc/Math.max(1,arm.cap)*100));
  function livePitch(i,arm) {
    return `<div class="live-pitch ${i===game.field?'on-mound':''}">${seatTag(i)}<b>${esc(arm.player.name)}</b><span>${arm.pc}/${arm.cap} 球</span>
      <progress value="${pitchProgress(arm)}" max="100" aria-label="${esc(arm.player.name)} 用球進度"></progress></div>`;
  }
  const playCodes={HR:'全壘打','1B':'一壘安打','2B':'二壘安打','3B':'三壘安打',K:'三振',BB:'四壞保送',IBB:'敬遠',
    HBP:'觸身球',SH:'犧牲觸擊',SF:'犧牲飛球',GO:'滾地出局',FO:'飛球出局',LO:'平飛出局',PO:'高飛小球',E:'失誤',DP:'雙殺',FC:'野手選擇'};
  const fieldLabels={P:'投手',C:'捕手','1B':'一壘','2B':'二壘','3B':'三壘',SS:'游擊',LF:'左外野',CF:'中外野',RF:'右外野'};
  const halfLabel=(g,p)=>`${p.inning} 局${p.i===g.home?'下':'上'}`;
  function contactDirection(ball){
    if(!ball)return '—';
    if(ball.type===0&&fieldLabels[ball.pos]&&!['LF','CF','RF'].includes(ball.pos))return fieldLabels[ball.pos]+'方向';
    const angle=ball.spray;
    if(!Number.isFinite(angle))return ['左外野','中外野','右外野'][ball.dir]??'—';
    return angle<-33?'左外野線':angle<-22?'左外野':angle<-9?'左中外野':angle<=9?'中外野':angle<=22?'右中外野':angle<=33?'右外野':'右外野線';
  }
  const contactMeta=play=>{
    const ball=play.ball;
    return [Number.isFinite(ball?.ev)?ball.ev.toFixed(1)+' mph':'—',Number.isFinite(ball?.angle)?Math.round(ball.angle)+'°':'—',contactDirection(ball),Number.isFinite(ball?.range)?Math.round(ball.range)+' ft':'—'];
  };
  function playLedger(g){
    const groups=new Map();
    const plateTexts=new Set();
    for(const play of g.plays.slice().reverse()){
      const key=`${play.inning}-${play.i}`;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(play);
      plateTexts.add(`${g.state[play.i].map.get(play.hitter)?.name} · ${play.text}`);
    }
    const fieldEvents=g.log.filter(text=>!plateTexts.has(text)).reverse();
    return `<section class="scorebook-ledger" aria-labelledby="scorebook-ledger-title">
      <div class="scorebook-section-title"><h2 id="scorebook-ledger-title">逐打席紀錄</h2><strong>${g.plays.length} 打席</strong></div>
      <p class="ledger-description">按半局展開。初速、仰角與落點為引擎產生的終結擊球資料。</p>
      <div class="scorebook-ledger-scroll" tabindex="0" role="region" aria-label="本場打席，可捲動">
      ${[...groups].map(([key,plays],index)=>`<details class="scorebook-half" data-log-half="${key}" ${index===0?'open':''}>
        <summary><b>${halfLabel(g,plays[0])} · ${esc(teamName(plays[0].i))}</b><span>${plays.length} 打席</span></summary>
        <div class="play-ledger-rows">${plays.map(play=>{
          const name=g.state[play.i].map.get(play.hitter)?.name;
          const pitcher=g.state[1-play.i].map.get(play.pitcher)?.name;
          const fields=['擊球初速','擊球仰角','擊球方向','落點深度'];
          return `<article class="play-ledger-row" data-play-kind="${book.playKind(play)}">
            <header><div><b>${esc(name)}</b><span>${esc(playCodes[play.code]??play.code)}</span></div><small>${esc(pitcher)} · ${play.pitches} 球</small></header>
            <dl>${contactMeta(play).map((value,i)=>`<div><dt>${fields[i]}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
            <p>${esc(play.text)}</p></article>`;
        }).join('')}</div></details>`).join('')||'<p class="empty">首個打席結束後會出現紀錄。</p>'}
      </div><p class="ledger-description">三振、保送與未生成擊球追蹤的觸擊顯示「—」。引擎未模擬逐球球路或界外擊球數值。</p>
      <details class="other-play-events"><summary>換投、跑壘及其他場上紀錄</summary>${logList(fieldEvents)}</details>
    </section>`;
  }
  function resultChip(play) {
    const code=play.code;
    const kind=code==='HR'?'major':['1B','2B','3B'].includes(code)?'hit':['BB','IBB','HBP'].includes(code)?'base':
      code==='K'?'strikeout':code==='DP'?'double-play':'out';
    return `<span class="play-chip ${kind}" aria-label="${esc(playCodes[code])}" title="${esc(playCodes[code])}">${esc(code)}</span>`;
  }
  function liveLineup(g,off) {
    const seat=inspected??off, s=g.state[seat];
    return `<section class="panel live-lineup team-shade-${seat}">
      <div class="section-head"><h2>打序</h2><div class="lineup-switch" aria-label="查看球隊打序">${[1-g.home,g.home].map(i=>
        button('inspect-order',i===g.home?'主隊':'客隊',{cls:'small',extra:'data-seat="'+i+'" aria-pressed="'+(seat===i)+'"'})).join('')}</div></div>
      <p class="lineup-caption">${seatTag(seat)} ${esc(teamName(seat))}<span>${seat===off?'進攻中 · ':''}今日打席</span></p>
      <ol class="lineup-scorecard">
       ${s.lineup.map((row,j)=>{
         const last=g.plays.filter(p=>p.i===seat&&p.hitter===row.id).slice(-4);
         return `<li class="${seat===off&&j===s.bi?'at-bat':''}" ${seat===off&&j===s.bi?'aria-current="true"':''}><span>${j+1}</span><small>${row.pos}</small><b>${esc(s.map.get(row.id).name)}</b><span class="plays">${last.map(resultChip).join('')||'<span class="muted">—</span>'}</span></li>`;
       }).join('')}
      </ol>
      <div class="scorecard-legend">${[['BB','四死球'],['1B','安打'],['HR','全壘打'],['K','三振'],['DP','雙殺']].map(([code,label])=>
        `<span>${resultChip({code})} ${label}</span>`).join('')}</div>
    </section>`;
  }
  const fatigueText=['體力充沛','開始輕微疲勞','明顯疲勞：容易陷入危機','已超過常態用球數：疲勞快速加重'];
  // Situations that pause the game and ask a human manager about the pitcher on the mound (once per pitcher and
  // situation; a crisis asks again in a later inning). Reaching the safety limit is not a question: he must leave.
  function pendingPrompt() {
    const g=game, i=g.field, arm=g.state[i].arm;
    if (g.done||!isHuman(i)||!E.canPitchChange(g,i)||!E.pen(g,i).length) return null;
    if (E.needsChange(g)) return {kind:'limit',must:true};
    const seen=promptSeen.get(arm)??new Set(); promptSeen.set(arm,seen);
    if (seen.has('all')) return null;
    const h=E.currentH(g), third=(arm.faced?.get(h.id)??0)>=2, risp=!!(g.bases[1]||g.bases[2]), stage=E.fatigueStage(arm), target=E.reliefTarget(arm);
    if (arm.runs>=4&&!seen.has('runs')) return {kind:'runs'};
    if (stage===3&&!seen.has('cap')) return {kind:'cap'};
    if (risp&&(stage>=2||third&&arm.starter)&&!seen.has('crisis'+g.inning)) return {kind:'crisis',third,stage};
    if (target&&arm.outs>=target&&!seen.has('target')) return {kind:'target',target};
    return null;
  }
  function askPitcher(resume) {
    const p=pendingPrompt();
    if (!p) return false;
    pitchPrompt={...p,resume,arm:game.state[game.field].arm};
    stop();
    document.getElementById('live').textContent=promptTitle(pitchPrompt);
    return true;
  }
  function promptTitle(q) {
    return q.must?'已達保險上限，必須換投':({runs:'失分偏多',cap:'已達常態用球數',crisis:'得點圈危機',target:'已完成預設任務'})[q.kind]+'，要換投嗎？';
  }
  function promptReason(q) {
    const arm=q.arm, name=esc(arm.player.name), h=E.currentH(game), on=['一','二','三'].filter((_,i)=>game.bases[i]).join('、');
    if (q.must) return `${name} 已投 ${arm.pc} 球，達到保險上限 ${E.hardCap(arm)} 球，請選擇接手的投手。`;
    if (q.kind==='runs') return `${name} 本場已失 ${arm.runs} 分（${arm.pc} 球）。`;
    if (q.kind==='cap') return `${name} 已投 ${arm.pc} 球，${arm.pc>arm.cap?'超過':'達到'}常態用球數 ${arm.cap} 球。再投下去疲勞會越來越快加重。`;
    if (q.kind==='target') return `${name} 已完成預設的 ${q.target} 個出局（${arm.pc} 球）。`;
    const why=[q.stage>=2?`已投 ${arm.pc} 球（常態 ${arm.cap}），${fatigueText[q.stage]}`:'',q.third?`第三次面對 ${esc(h.name)}`:''].filter(Boolean).join('，');
    return `${name} ${why}。${on}壘有人，${game.outs} 出局。`;
  }
  function reliefCandidate(game,p) {
    const seat=game.field, set=game.sets[seat], bulk=p.id===game.state[seat].bulk;
    const role=bulk?'二先發':p.id===set.closer?'終結者':E.bullpenGroups[E.bullpenPlan(set,p).group];
    const usage=bulk&&p.pitcher.sp?'SP':'RP';
    const [k]=seasonPitchingRates(p);
    return {p,role,overall:armOverall(p,usage),k:pct(k),velo:p.pitcher.velo,
      fresh:Math.round(E.fresh(p,game.history,game.day)),capacity:E.capacity(p,game.history,game.day,bulk?'bulk':false)};
  }
  function reliefDetails(candidate) {
    if(!candidate)return '';
    const {p,overall,k,velo,fresh,capacity}=candidate;
    return `<span>綜合評分 <b>${display(overall)}</b></span><span>速球均速 <b>${display(velo)}${velo==null?'':' mph'}</b></span><span>K% <b>${display(k)}</b></span>${historicalSeason(p)?`<span>${seasonYear(p)} 例行賽</span>`:''}<span>體力 <b>${fresh}%</b> · 約 ${capacity} 球</span>`;
  }
  function reliefPicker(task,caption,candidates,disabled=false) {
    const id=task+'-choice';
    const optionsList=candidates.map(c=>[c.p.id,c.p.name+' · '+c.role]);
    return `<label>${caption}<select id="${id}" data-relief-picker aria-describedby="${id}-stats" ${disabled?'disabled':''}>${options(optionsList,optionsList[0]?.[0])}</select></label>
      <div id="${id}-stats" class="relief-option-stats" aria-live="polite">${reliefDetails(candidates[0])}</div>`;
  }
  function pitchPromptView(candidates) {
    const q=pitchPrompt;
    if (!q||phase!=='game') return '';
    const arm=q.arm, i=game.field;
    return `<div class="pitch-prompt-backdrop"><section class="pitch-prompt team-shade-${i}" role="dialog" aria-modal="true" aria-labelledby="pitch-prompt-title">
      <p class="eyeline">${seatTag(i)} ${esc(teamName(i))} 守備 · ${game.inning} 局${i===game.home?'上':'下'}</p>
      <h2 id="pitch-prompt-title">${esc(promptTitle(q))}</h2>
      <p>${promptReason(q)}</p>
      <p class="fact-line">${esc(arm.player.name)} · ${arm.pc}/${arm.cap} 球 · 安／失分 ${arm.h}/${arm.runs} · 三振 ${arm.k} · 保送 ${arm.bb}</p>
      ${reliefPicker('prompt-change','接手投手',candidates)}
      <div class="action">${button('prompt-change','換投',{cls:'primary'})}${q.must?'':button('prompt-keep','續投')}</div>
      ${q.must?'':`<label class="check"><input type="checkbox" id="prompt-mute">本場不再詢問這位投手</label>`}
    </section></div>`;
  }
  function closePrompt(changed) {
    const q=pitchPrompt; if (!q) return;
    const seen=promptSeen.get(q.arm)??new Set(); promptSeen.set(q.arm,seen);
    if (!changed) {seen.add(q.kind==='crisis'?'crisis'+game.inning:q.kind); if (document.getElementById('prompt-mute')?.checked) seen.add('all');}
    pitchPrompt=null;
    // pick up what the dialog interrupted
    if (q.resume==='auto') togglePlay();
    else if (q.resume==='half') fastForward(false);
    else if (q.resume&&q.resume!=='none') playOne(q.resume);
  }
  function pitcherPanel(arm,h,off,dec,changePitcher) {
    const p=arm.player.pitcher, left=Math.max(0,arm.cap-arm.pc);
    const target=E.reliefTarget(arm);
    const usage={starter:'先發',opener:'開局投手',bulk:'LRP 二先發',relief:arm.reliefRole??'後援'}[arm.usage];
    const hit=h.hitter.data[p.hand]||h.hitter.data.R;
    const hitRates=E.adjustedRates(h.hitter,hit,'batter');
    return `<section class="panel pitcher-panel team-shade-${dec}">
      ${U.section('當前打席投打對決','Duel')}
      <div class="duel-roles">
        <div class="batter-focus"><div class="eyeline">${seatTag(off)} 輪到打擊</div>
          <b class="duel-player">${esc(h.name)}</b>
          <p class="meta-line">${E.battingSide(h.hitter,p)==='L'?'左打':'右打'} · ${esc(h.hitter.main)} · ${display(h.hitter.scout?.stats.pa??(historicalSeason(h)?null:h.hitter.pa))} PA${seasonSuffix(h)}</p>
          ${metrics([['OPS',h.hitter.season?.ops],['對本投手 K%',pct(hitRates[0])],['對本投手 BB%',pct(hitRates[1])]])}
        </div>
        <div class="pitcher-focus"><div class="eyeline">${seatTag(dec)} 場上投手</div>
          <h3 class="duel-player">${esc(arm.player.name)}</h3>
          <p class="meta-line">${p.hand==='L'?'左投':'右投'} · ${usage}${target?' · 預設 '+target+' 個出局':''}${seasonSuffix(arm.player)}</p>
          <div class="pitch-work"><span><b>${arm.pc}</b> / ${arm.cap} 球</span><span>常態餘量 ${left} 球</span><span>保險上限 ${E.hardCap(arm)} 球</span></div>
          <p class="fatigue-stage stage-${E.fatigueStage(arm)}">${fatigueText[E.fatigueStage(arm)]}</p>
          <progress value="${pitchProgress(arm)}" max="100" aria-label="本場用球進度"></progress>
          ${metrics([['局數',Math.floor(arm.outs/3)+'.'+arm.outs%3],['安／失分',arm.h+'/'+arm.runs],['三振',arm.k],['保送',arm.bb],[seasonYear(arm.player)+' ERA',p.season?.era],[seasonYear(arm.player)+' WHIP',p.season?.whip],['起始體力',Math.round(arm.fresh),'%'],[fastName(p),p.velo,'mph']])}
        </div>
      </div>
      ${changePitcher}
    </section>`;
  }
  function gameView() {
    const g=game, dec=g.field, off=E.offense(g), h=E.currentH(g), arm=g.state[dec].arm;
    const mode=g.inning+' 局'+(dec===g.home?'上':'下');
    const upcoming=E.due(g,off).map(p=>{
      const profile=p.hitter.data[arm.player.pitcher.hand]||p.hitter.data.R;
      const rates=E.adjustedRates(p.hitter,profile,'batter');
      return [p.name,E.battingSide(p.hitter,arm.player.pitcher),pct(rates[0]),pct(rates[1])];
    });
    const bench=E.bench(g,off), reserves=E.bench(g,dec), rel=E.pen(g,dec);
    const second=g.state[dec].bulk;
    const candidates=rel.map(p=>reliefCandidate(g,p));
    const canChange=E.canPitchChange(g,dec);
    const changePitcher=isHuman(dec)?`<div class="mound-action">
      ${rel.length?`<div class="relief-action">${reliefPicker('pitch-change','換投',candidates,auto||!canChange)}${button('pitch-change','確定換投',{cls:'small',disabled:auto||!canChange})}</div>`:''}
      ${second?`<p class="fact-line">二先發 ${esc(g.state[dec].map.get(second).name)} 預定第 2 局接手。</p>`:''}
      ${!rel.length?'<p class="fact-line">本隊沒有尚未登板的待命投手。</p>':!canChange?'<p class="fact-line">面對三名打者或投完半局後可換投。</p>':''}
    </div>`:'';
    const steal=[0,1].filter(i=>g.bases[i]&&!g.bases[i+1]);
    const onBase=g.bases.map((r,i)=>r?['一','二','三'][i]+'壘 '+g.state[off].map.get(r.id).name:null).filter(Boolean).join(' · ');
    const last=g.plays.at(-1);
    const context=`<div class="match-head"><div class="match-teams">${[1-g.home,g.home].map(i=>`<span>${seatTag(i)} ${esc(teamName(i))}<b>${g.scores[i]}</b></span>`).join('')}</div>
      <p class="match-meta">第 ${gameNo()} 戰 · ${esc(g.park.name)} · 系列賽 ${series.wins.join('–')}</p></div>`;
    const strip=`<div class="score-strip"><div class="situation">
      <div class="inning-state"><strong>${mode}</strong>
        <span class="out-count"><b>${g.outs} 出局</b><span class="out-dots" aria-hidden="true">${[1,2].map(x=>`<i class="${g.outs>=x?'lit':''}"></i>`).join('')}</span></span>
        <span class="base-icons" aria-hidden="true">${[2,1,0].map(i=>`<i class="${g.bases[i]?'lit':''}"></i>`).join('')}</span></div>
      <b class="runner-state">${esc(onBase||'壘上無人')}</b></div>
      <div class="pitch-strip">${[1-g.home,g.home].map(i=>livePitch(i,g.state[i].arm)).join('')}</div>
      ${isHuman(dec)&&!auto&&canChange&&rel.length?'<a class="direct-pitch" href="#pitch-change-choice">換投</a>':''}</div>`;
    const prev=`<div class="last-play"><span>上一打席</span>${last?`${resultChip(last)}<b>${esc(last.text)}</b>${last.ball?`<small>${Math.round(last.ball.ev)} mph · ${Math.round(last.ball.angle)}°${last.ball.range?' · '+Math.round(last.ball.range)+' ft':''}</small>`:''}`:'<b>等待首個打席</b>'}</div>`;
    return `${pitchPromptView(candidates)}<header class="game-edition"><h1>比賽實況</h1><p>${esc(g.park.name)} · 第 ${gameNo()} 戰</p></header>${scoreboard(g,strip,context)}
      <div class="live-toolbar">
        <div class="live-actions">
          ${button('play',auto?'暫停播報':'自動播報')}
          ${button('step','下一打席',{cls:'primary',extra:'id="next-appearance"',disabled:auto})}
          <div class="speed-switch" aria-label="播報速度">${[[900,'慢'],[410,'中'],[160,'快']].map(([ms,txt])=>button('speed',txt,{cls:'small',extra:`data-ms="${ms}" aria-pressed="${speed===ms}"`})).join('')}</div>
          ${button('half','快轉至換邊',{disabled:auto})}${button('finish','交給電腦打完',{disabled:auto})}
          <a class="command-jump" href="#commands">局中指令</a>
        </div>${prev}
      </div>
      <div class="scorebook-live-context"><span>打者 <b>${esc(h.name)}</b></span><span>投手 <b>${esc(arm.player.name)}</b></span><nav class="record-jumps" aria-label="跳至比賽紀錄"><a href="#scorebook-spray-title">擊球分布</a><a href="#scorebook-ledger-title">逐打席紀錄</a></nav></div>
      <div class="game-board scorebook-management">
        <div class="game-order">${liveLineup(g,off)}
          <section class="panel upcoming">${U.section('接下來三棒','Upcoming')}
            ${table(['球員','打擊側','K%','BB%'],upcoming)}
          </section>
        </div>
        ${pitcherPanel(arm,h,off,dec,changePitcher)}
        <section class="scorebook-spray" aria-labelledby="scorebook-spray-title">
          <div class="scorebook-section-title"><h2 id="scorebook-spray-title">本半局擊球分布</h2><strong>${mode}</strong></div>
          <div class="spray-key"><span><i class="hit-line"></i>安打・實線</span><span><i class="out-line"></i>擊球出局・虛線</span><span><i class="other-line"></i>其他擊球・點線</span></div>
          <canvas width="650" height="390" id="spray-canvas" role="img" aria-label="${esc(mode)}擊球分布圖，安打為實線，出局為虛線。每顆有資料的擊球也列於逐打席紀錄。"></canvas>
          <div class="spray-caption"><b>${esc(g.park.name)}</b><span>${esc(onBase||'壘上無人')}</span></div>
        </section>
      </div>
      <div class="scorebook-live-desk">
        <div class="game-duel">
          <section class="panel" id="commands">${U.section('總教練調度決策席')}
            ${auto?'<p class="fact-line">暫停播報後可操作。</p>':''}
            ${isHuman(off)?`<div class="control-row"><h3>${seatTag(off)} ${esc(teamName(off))} 進攻</h3>
              <div class="substitutions">
                ${bench.length?benchPicker('pinch','代打',bench,auto):''}
                ${bench.length&&onBase?`<div><label>要換下的跑者<select id="prbase" ${auto?'disabled':''}>${options(g.bases.flatMap((r,i)=>r?[[i,g.state[off].map.get(r.id).name]]:[]),null)}</select></label>
                  ${benchPicker('pinch-run','代跑',bench,auto)}</div>`:''}
              </div>
              <div class="action">${button('bunt','這一棒觸擊',{cls:'danger',disabled:auto})}${steal.map(i=>button('steal','盜'+(i===0?'二':'三')+'壘（約 '+Math.round(E.stealChance(g,i)*100)+'%）',{cls:'danger',extra:`data-base="${i}" title="預估成功率：已考慮跑者速度與盜壘習慣、場上投手牽制、捕手臂力"`,disabled:auto})).join('')}</div>
              ${steal.length?'<p class="fact-line">盜壘成功率已考慮跑者速度與盜壘習慣、場上投手牽制及捕手臂力。手動盜壘沒有挑起跑時機，會比跑者平常的成功率低。</p>':''}
              ${tactics(off,auto,['bat','run'])}
            </div>`:''}
            ${isHuman(dec)?`<div class="control-row"><h3>${seatTag(dec)} ${esc(teamName(dec))} 守備</h3>
              <div class="action">${button('ibb','敬遠這一棒',{cls:'danger',disabled:auto})}</div>
              ${reserves.length?`<label>守備更換位置<select id="defpos" ${auto?'disabled':''}>${options(E.POS.filter(k=>k!=='DH').map(k=>[k,k]),'C')}</select></label>
              ${selectAction('def-sub','換上板凳守備',reserves.map(p=>[p.id,p.name]),'',auto)}`:''}
              <div class="control-grid"><label>在場守位對調<select id="swap-choice" ${auto?'disabled':''}>${options(E.POS.filter(k=>k!=='DH').flatMap((a,j,all)=>all.slice(j+1).map(b=>[a+'/'+b,a+' 和 '+b])),null)}</select></label>${button('swap','對調',{cls:'small',disabled:auto})}</div>
              ${tactics(dec,auto,['pitch'])}
            </div>`:''}
            ${notice()}
          </section>
          <details class="panel game-tactics"><summary>兩隊完整戰術設定</summary>
            ${teams.map((t,i)=>isHuman(i)?`<div class="control-row"><h3>${esc(t.name)}</h3>${tactics(i,auto,undefined,'-full')}</div>`:'').join('')}
          </details>
        </div>
        ${playLedger(g)}
      </div>
      <div class="footer">${button('restart','回開賽設定',{cls:'quiet'})}</div>`;
  }
  const decisionLabels=[['w','W','勝投'],['l','L','敗投'],['hold','H','中繼成功'],['sv','SV','救援成功'],['bsv','BSV','救援失敗']];
  function boxPitcherName([name,row]) {
    return `<span class="box-pitcher-name">${esc(name)}${decisionLabels.filter(([key])=>row[key]).map(([,abbr,label])=>`<abbr title="${label}">${abbr}<span class="sr-only"> ${label}</span></abbr>`).join('')}</span>`;
  }
  function resultTables(g,games,cumulative) {
    const scope=cumulative?'系列':'本場';
    return `<div class="cumulative-grid">${g.state.map((s,i)=>{
      const hitters=[...book.aggregate(games,'bat',i).values()];
      const pitchers=[...book.aggregate(games,'pitch',i).values()];
      if(cumulative){
        hitters.sort((a,b)=>(book.ops(b)??-1)-(book.ops(a)??-1)||b.pa-a.pa);
        pitchers.sort((a,b)=>b.outs-a.outs||b.pa-a.pa);
      }else pitchers.sort((a,b)=>s.stints.findIndex(arm=>arm.id===a.id)-s.stints.findIndex(arm=>arm.id===b.id));
      const innings=x=>Math.floor(x.outs/3)+'.'+x.outs%3;
      const batterHeaders=['打者',...(cumulative?['OPS','xwOBA*','G']:[]),'PA','AB','H','2B','3B','HR','BB','HBP','K','R','RBI'];
      const pitcherHeaders=['投手','IP','BF','H','R','ER','ERA','BB','K','球數',...(cumulative?['被 OPS','被 xwOBA*','G','W','L','HLD','SV','BSV']:[])];
      const batterRows=hitters.map(x=>[s.map.get(x.id)?.name,...(cumulative?[...seriesRates(x),x.g]:[]),x.pa,x.ab,x.h,x.d,x.t,x.hr,x.bb,x.hbp,x.k,x.r,x.rbi]);
      const pitcherRows=pitchers.map(x=>[cumulative?s.map.get(x.id)?.name:[s.map.get(x.id)?.name,x],
        innings(x),x.pa,x.h,x.r,x.er,book.era(x)?.toFixed(2)??'—',x.bb,x.k,x.pc,
        ...(cumulative?[...seriesRates(x),x.g,...decisionLabels.map(([key])=>x[key])]:[])]);
      return `<section class="cumulative-team"><h3>${seatTag(i)} ${esc(teamName(i))}</h3><h4>打擊</h4>
        ${table(batterHeaders,batterRows,`${teamName(i)} ${scope}打擊成績`)}
        <h4>投球</h4>
        ${table(pitcherHeaders,pitcherRows,`${teamName(i)} ${scope}投球成績`,cumulative?undefined:boxPitcherName)}
      </section>`;
    }).join('')}</div>`;
  }
  function resultStats() {
    const cumulative=resultScope==='series';
    const subtitle=cumulative?`已計入 ${series.games.length} 場完賽`:`第 ${series.games.length} 戰 · ${esc(game.park.name)}`;
    return `<p class="result-stat-period">${subtitle}</p>
      ${resultTables(game,cumulative?series.games:series.games.slice(-1),cumulative)}
      ${cumulative?'<p class="ledger-description">* xwOBA 採模擬估計。</p>':''}`;
  }
  function resultView() {
    const g=game, champ=series.wins.findIndex(x=>x>=series.schedule.win);
    const wi=g.scores[0]>g.scores[1]?0:1;
    const gameResult=series.games.at(-1), decisions=gameResult.stats.decisions, points=book.turningPoints(g);
    const decisionName=id=>id==null?'—':players.get(id)?.name??'—';
    return heading(champ>=0?teamName(champ)+' 贏下對戰':teamName(wi)+' 拿下第 '+series.games.length+' 戰',
      '系列賽 '+teamName(0)+' '+series.wins[0]+'–'+series.wins[1]+' '+teamName(1),
      `<div class="result-actions"><a href="#result-stat-title">投打統計</a>${champ<0?button('next-game','下一戰賽前調度',{cls:'primary'}):''}</div>`)+
      scoreboard(g)+`<section class="decision-strip" aria-label="投手勝敗與救援">${[['勝投',decisions.win],['敗投',decisions.loss],['救援成功',decisions.save]].map(([label,id])=>`<div><span>${label}</span><strong>${esc(id==null&&label==='救援成功'?'無':decisionName(id))}</strong></div>`).join('')}</section>
      <div class="scorebook-recap">
        <section class="win-report" aria-labelledby="win-report-title"><div class="scorebook-section-title"><h2 id="win-report-title">全場勝率</h2><strong>模擬估算</strong></div>
          <div class="win-legend">${[g.home,1-g.home].map(seat=>`<span class="win-team-${seat}"><i class="${seat===g.home?'solid':'dashed'}"></i>${esc(teamName(seat))}${seat===g.home?'（主）':'（客）'}</span>`).join('')}</div>
          <canvas id="win-chart" width="820" height="285" role="img" aria-label="兩隊從第一局至終場的估算勝率。轉折點標在該打席勝率上升的球隊曲線上。"></canvas>
        </section>
        <section class="turning-report" aria-labelledby="turning-title"><div class="scorebook-section-title"><h2 id="turning-title">比賽轉折點</h2><strong>|WPA| 前三</strong></div>
          <ol>${points.map(play=>{
            const seat=book.gainingTeam(play);
            return `<li class="win-team-${seat}"><div><small>${halfLabel(g,play)} · ${esc(teamName(play.i))} 打擊</small><b>${esc(g.state[play.i].map.get(play.hitter)?.name)}</b><span>${esc(playCodes[play.code]??play.code)}${play.ball?` · ${esc(contactDirection(play.ball))}`:''}</span></div><strong class="turn-gain"><small>${esc(teamName(seat))} 勝率</small>+${(Math.abs(play.wpa)*100).toFixed(1)} <small>百分點</small></strong></li>`;
          }).join('')}</ol>
        </section>
      </div>
      <details class="recap-method"><summary>勝率、投手判定與系列數據說明</summary><p>勝率以 2026 例行賽同局數、上下半局、分差、出局數與壘況的 Statcast 勝率估算。罕見局面採平滑估計。轉折點按打席造成的勝率變化絕對值排序，每個標記對應勝率上升的球隊。</p><p>ER 依模擬的無失誤、無捕逸半局重建及責任跑者判定。ERA 以總自責分和總投球局數換算為每九局自責分，未抓到出局時顯示「—」。系列 xwOBA 使用相近擊球的期望值，OPS 以各場原始計數重新計算。</p></details>
      <section class="cumulative-report" aria-labelledby="result-stat-title">
        <div class="scorebook-section-title result-stat-heading"><h2 id="result-stat-title">投打統計</h2><div class="result-stat-switch" role="group" aria-label="統計範圍">
          ${[['game','單場 Box Score'],['series','系列賽累積']].map(([scope,label])=>button('result-scope',label,{extra:`data-scope="${scope}" aria-controls="result-stats" aria-pressed="${resultScope===scope}"`})).join('')}
        </div></div>
        <div id="result-stats">${resultStats()}</div>
      </section>
      <div class="footer">${button('restart','回開賽設定',{cls:'quiet'})}${champ<0?button('next-game','下一戰賽前調度',{cls:'primary'}):''}</div>`;
  }
  function editorView() {
    const p=players.get(playerEditor), profile=p.hitter||p.pitcher;
    const pair=profile.overrides||{};
    const field=(name,title,value,max=95,min=0)=>`<label>${title}<input type="number" step="any" min="${min}" max="${max}" name="${name}" value="${value}" placeholder="沿用資料估值"></label>`;
    const rate=v=>v==null?'':Math.round(v*1000)/10;
    return heading('新秀能力編輯','修改目前使用的模擬能力。相同瀏覽器可保留你儲存的設定。')+`
      <section class="panel"><form id="editor-form">
      <label>選擇新秀<select id="edit-player">${options(data.players.filter(x=>x.rookie).map(x=>[x.id,x.name+' · '+rolename(x)]),p.id)}</select></label>
      <p class="fact-line">${[p.name,battingHand(p),p.pitcher&&(p.pitcher.hand==='L'?'左投':'右投'),p.provisional?'小樣本，使用暫定能力':'資料估值可自訂'].filter(Boolean).map(esc).join(' · ')}</p>
      ${playerStats(p)}
      <div class="team-settings" style="margin-top:.8rem">
        ${p.hitter?field('k','模擬三振率（%）',rate(pair.k))+field('bb','模擬保送率（%）',rate(pair.bb)):''}
        ${field('kL','對左 K%（優先）',rate(pair.kL))+field('kR','對右 K%（優先）',rate(pair.kR))+
          field('bbL','對左 BB%（優先）',rate(pair.bbL))+field('bbR','對右 BB%（優先）',rate(pair.bbR))+
          field('gb','滾地傾向（%）',rate(pair.gb))+field('fb','飛球傾向（%）',rate(pair.fb))}
        ${p.hitter?field('power','擊球初速修正（mph）',pair.power??'',12,-12)+field('speed','模擬衝刺速度（ft/s）',pair.speed??'',34,20)+
          field('steal','模擬盜壘修正',pair.steal??'',.20,-.20)+field('extra','模擬額外進壘修正',pair.extra??'',.13,-.13)+
          `<label>主要守位<select name="main">${options(E.POS.map(k=>[k,k]),p.hitter.main)}</select></label>`+
          E.POS.filter(k=>k!=='DH').map(k=>field('def'+k,k+' 守備能力',p.hitter.pos[k]?.rating??'',1,-1)).join(''):''}
        ${p.pitcher?field('spK','先發三振率（%）',rate(p.pitcher.overrides?.spK))+field('spBB','先發保送率（%）',rate(p.pitcher.overrides?.spBB))+
        field('rpK','後援三振率（%）',rate(p.pitcher.overrides?.rpK))+field('rpBB','後援保送率（%）',rate(p.pitcher.overrides?.rpBB))+
        field('spCap','先發常態球數',p.pitcher.spCap,130,10)+field('rpCap','後援常態球數',p.pitcher.rpCap,110,10)+
        `<label class="check"><input type="checkbox" name="sp" ${p.pitcher.sp?'checked':''} ${rookiePitchRoles.get(p.id)?.sp?'':'disabled'}>先發適性</label>
        <label class="check"><input type="checkbox" name="rp" ${p.pitcher.rp?'checked':''} ${rookiePitchRoles.get(p.id)?.rp?'':'disabled'}>後援適性</label>`:''}
      </div>
      ${notice()}
      <div class="action"><button class="primary" type="submit">儲存能力</button>${button('close-editor','返回開賽設定',{cls:'quiet'})}</div>
      </form></section>`;
  }
  function render() {
    const views={setup:settingsView,draft:draftView,trade:tradeView,lineup:lineupView,game:gameView,result:resultView,editor:editorView};
    const sameView=root.dataset.phase===phase;
    const focusId=sameView?document.activeElement?.id:null;
    const priorBoard=root.querySelector('[data-nomination]');
    const sameBoard=phase==='draft'&&draft.phase==='nominate'&&priorBoard?.dataset.nomination===`${draft.number}:${draft.nominator}`;
    const priorOffer=sameBoard&&priorBoard.querySelector('form')?new FormData(priorBoard.querySelector('form')):null;
    const tradeScroll=sameView?[...root.querySelectorAll('.trade-scroll')].map(el=>el.scrollTop):[];
    const allTacticsOpen=sameView&&root.querySelector('.game-tactics')?.open;
    const olderLog=sameView&&phase==='game'?[...root.querySelectorAll('.scorebook-half[open]')].map(el=>el.dataset.logHalf):[];
    const ledgerScroll=sameView&&phase==='game'?root.querySelector('.scorebook-ledger-scroll')?.scrollTop:0;
    const otherStartersOpen=sameView&&phase==='lineup'?root.querySelector('#starter-options-'+plannedTeam)?.open:undefined;
    const lineupScroll=sameView&&phase==='lineup'
      ?[...root.querySelectorAll('.lineup-scroll,.bullpen-scroll')].map(el=>[el.id,el.scrollLeft,el.scrollTop]):[];
    root.dataset.phase=phase;
    root.innerHTML=U.shell(phase,views[phase]());
    if (!sameView) window.scrollTo(0,0);
    const nextBoard=root.querySelector('[data-nomination]');
    if (priorOffer&&nextBoard) {
      const choices=[...nextBoard.querySelectorAll('input[type="radio"]:enabled')];
      const amount=nextBoard.querySelector('input[name="amount"]');
      if (amount) amount.value=priorOffer.get('amount');
      for (const [name,value] of priorOffer) {
        const savedChoice=choices.find(input=>input.name===name&&input.value===value);
        if (savedChoice) savedChoice.checked=true;
      }
    }
    if (focusId) document.getElementById(focusId)?.focus({preventScroll:true});
    root.querySelectorAll('.trade-scroll').forEach((el,i)=>el.scrollTop=tradeScroll[i]??0);
    if (allTacticsOpen) root.querySelector('.game-tactics').open=true;
    if (otherStartersOpen!==undefined) root.querySelector('#starter-options-'+plannedTeam).open=otherStartersOpen;
    for (const [id,x,y] of lineupScroll) document.getElementById(id)?.scrollTo(x,y);
    if (phase==='game') {
      ScoreField.draw(root.querySelector('#spray-canvas'),game.park,game);
      for(const half of root.querySelectorAll('.scorebook-half'))if(olderLog.includes(half.dataset.logHalf))half.open=true;
      if(ledgerScroll)root.querySelector('.scorebook-ledger-scroll').scrollTop=ledgerScroll;
    }
    if (phase==='result') book.drawWin(root.querySelector('#win-chart'),game,book.turningPoints(game));
    if (nextBoard&&!sameBoard) motion.deal(nextBoard);
  }
  function safe(action,{revealNomination=false,chosenId,skippedNomination=false}={}) {
    const board=revealNomination?root.querySelector('[data-nomination]'):null;
    const oldRound=board?draft.number:null, oldNominator=board?draft.nominator:null;
    try {message=''; savedNotice=false; action();}
    catch (e) {message=e.message||String(e); stop();console.error(e);}
    if (board&&!message&&draft.number!==oldRound) {
      const cards=[...board.querySelectorAll('[data-player]')];
      const picked=skippedNomination?null:chosenId??draft.lot?.id??cards.find(card=>!draft.available.some(player=>player.id===Number(card.dataset.player)))?.dataset.player;
      if (picked||skippedNomination) {
        nominationPending=true;
        document.getElementById('live').textContent=skippedNomination
          ?`已跳過第 ${draft.number} 籤，候選牌已放回牌底並重抽。${teamName(oldNominator)}剩 ${draft.skipsRemaining[oldNominator]} 次。`
          :`已提名 ${players.get(Number(picked)).name}。其餘候選暫存，競標後更新。`;
        motion.collect(board,picked).catch(error=>console.error(error)).finally(()=>{
          nominationPending=false;
          finishAction(true);
        });
        return;
      }
    }
    finishAction();
  }
  function finishAction(fromNomination=false) {
    const wasBidding=!!root.querySelector('.nominated-auction');
    if (phase==='draft'&&draft.done) enterTrade();
    render();
    if (fromNomination||wasBidding&&root.querySelector('[data-nomination]')) {
      const heading=root.querySelector('#nomination-title, #auction-player');
      if (heading) {
        heading.focus({preventScroll:true});
        const top=heading.getBoundingClientRect().top;
        const masthead=root.querySelector('.masthead')?.getBoundingClientRect().bottom??0;
        if (top<masthead||top>window.innerHeight*.6) heading.scrollIntoView({block:'start'});
      }
    }
    queueAuction();
  }
  function queueAuction() {
    if (auctionTimer!==null) clearTimeout(auctionTimer);
    auctionTimer=null;
    if (phase!=='draft') return;
    if (draft.done) {enterTrade(); render();return;}
    if (isHuman(draft.turn)) return;
    const delay=draft.phase==='nominate'&&motion.enabled()?560:320;
    auctionTimer=setTimeout(()=>{
      auctionTimer=null;
      if (phase==='draft'&&!nominationPending&&!draft.done&&!isHuman(draft.turn)) safe(()=>E.aiDraft(draft),{revealNomination:draft.phase==='nominate'});
    },delay);
  }
  function saveSettings(form) {
    const f=new FormData(form);
    const mode=f.get('mode'), selectedFormat=f.get('format');
    const seriesFormat=seriesFormats(mode).includes(selectedFormat)?selectedFormat:mode==='two'?'bo5':'bo3';
    const pools=f.getAll('pool');
    for (const input of form.querySelectorAll('input[name="pool"]:disabled')) {
      if (settings.pools.includes(input.value)) pools.push(input.value);
    }
    settings={mode,format:seriesFormat,draftMode:f.get('draftMode')||'blind',budget:Number(f.get('budget')),lots:f.has('lots')?Number(f.get('lots')):settings.lots,pools,
      teams:[0,1].map(i=>({name:f.get('name'+i).trim(),hitters:Number(f.get('hitters'+i)),park:Number(f.get('park'+i))}))};
  }
  function finishGame() {
    E.record(game);
    const wi=game.scores[0]>game.scores[1]?0:1;
    series.wins[wi]++; series.games.push({winner:wi,score:[...game.scores],stats:book.summarize(game)});
    stop();resultScope='game';phase='result';
    document.getElementById('live').textContent=teamName(wi)+' 贏得這場比賽';
  }
  function playOne(cmd='normal',all=false,resume=cmd) {
    if (pitchPrompt) return 'prompt';
    game.newHalf=false;
    E.aiMoves(game,i=>all||!isHuman(i));
    if (game.newHalf||game.done) {if (game.done) finishGame(); return;}
    if (!all&&askPitcher(resume)) return 'prompt';
    E.step(game,cmd);
    if (game.done) finishGame();
  }
  function stop() {
    if (clock!=null) clearInterval(clock);
    clock=null;auto=false;
  }
  function togglePlay() {
    if (auto) {stop();return;}
    auto=true;
    startClock();
  }
  function startClock() {
    clock=setInterval(()=>{
      safe(()=>{
        if (playOne('normal',false,'auto')==='prompt'||phase!=='game'||game.newHalf) stop();
      });
    },speed);
  }
  const get=id=>document.getElementById(id)?.value;
  function executeTrade() {
    if (!E.trade(teams,trade.lists)) throw Error('交易後仍須滿足雙方人數、守位及先發／後援適性。');
    trade.log.unshift('交易完成');
    trade.pending=false;trade.lists=[[],[]];
  }
  function offerTrade() {
    if (!E.legalTrade(teams,trade.lists)) throw Error('請各選等量的 1～3 人，且交易後須符合雙方陣容。');
    trade.limit[trade.from]--;
    if (settings.mode==='two') {trade.pending=true;return;}
    const score=(list,team)=>list.reduce((total,id)=>{
      const r=team.roster.find(x=>x.player.id===id);
      return total+(r.role==='H'?E.hittingQuality(r.player)-45:E.pitchingQuality(r.player)+20);
    },0);
    if (score(trade.lists[0],teams[0])>=score(trade.lists[1],teams[1])-1.5) executeTrade();
    else {trade.log.unshift('電腦拒絕交易');trade.lists=[[],[]];}
  }
  function doSub(kind,id,target) {
    if (!E.changeBatter(game,id,kind,target)) throw Error('目前無法完成這次換人。');
  }
  function fastForward(whole) {
    for (let i=0;i<(whole?1000:150)&&phase==='game';i++) {
      if (playOne('normal',whole,'half')==='prompt') break;
      if (!whole&&game.newHalf) break;
    }
  }
  root.addEventListener('submit',event=>{
    event.preventDefault();
    if (nominationPending) return;
    const f=event.target;
    if (f.id==='nominate-form') {
      const values=new FormData(f), pick=values.get('pick');
      safe(()=>{
        if (!pick||!E.nominate(draft,Number(pick),Number(values.get('amount')),values.get('role-'+pick)||undefined)) throw Error('請選擇球員並輸入可開價的金額。');
      },{revealNomination:true,chosenId:pick});
      return;
    }
    safe(()=>{
      if (f.id==='setup-form') {
        saveSettings(f);
        if (settings.teams.some(t=>!t.name)||settings.teams[0].name===settings.teams[1].name)
          throw Error('兩隊名稱都需要填寫，而且要能區別兩隊。');
        const pool=selectedPlayers();
        draftPick=null;draftPositionNotice=null;
        draft=E.openDraft(pool,settings); sets=null;series=null;game=null;phase='draft';
      } else if (f.id==='bid-form') {
        const values=new FormData(f);
        if (!E.bid(draft,Number(values.get('amount')),values.get('role')||undefined)) throw Error('請輸入可競標的金額。');
      } else if (f.id==='editor-form') {
        const p=players.get(playerEditor), data=Object.fromEntries(new FormData(f)), output={};
        function rates(keys,asPercent=true) {
          return Object.fromEntries(keys.filter(k=>data[k]!=null&&data[k]!=='').map(k=>[k,Number(data[k])/(asPercent?100:1)]));
        }
        const common=['kL','kR','bbL','bbR','gb','fb'];
        if (p.hitter) output.hitter={...rates(['k','bb',...common]),...rates(['power','speed','steal','extra'],false),
          main:data.main,defense:Object.fromEntries(E.POS.filter(k=>data['def'+k]).map(k=>[k,Number(data['def'+k])]))};
        if (p.pitcher) output.pitcher={...rates(['spK','spBB','rpK','rpBB',...common]),...rates(['spCap','rpCap'],false),
          sp:data.sp==='on',rp:data.rp==='on'};
        applyOverride(p,output);saved[p.id]=output;
        try {localStorage.setItem(rookieStorageKey,JSON.stringify(saved));message='能力已儲存。';}
        catch {message='能力已套用到本次遊戲。瀏覽器未提供本機儲存。';}
        savedNotice=true;
      }
    });
  });
  root.addEventListener('change',e=>{
    const t=e.target;
    if (phase==='game'&&t.hasAttribute('data-bench-picker')) {
      const player=E.bench(game,E.offense(game)).find(p=>p.id===Number(t.value));
      document.getElementById(t.id+'-stats').innerHTML=player?benchDetails(t.dataset.benchPicker,player):'';
      return;
    }
    if (phase==='game'&&t.hasAttribute('data-relief-picker')) {
      const pitcher=E.pen(game,game.field).find(p=>p.id===Number(t.value));
      document.getElementById(t.id+'-stats').innerHTML=pitcher?reliefDetails(reliefCandidate(game,pitcher)):'';
      return;
    }
    if (t.name==='pick'&&t.form?.id==='nominate-form'&&!nominationPending) {
      const card=t.closest('[data-player]');
      motion.select(card);
      document.getElementById('live').textContent=`已選擇 ${card.querySelector('.nominee-name').textContent}。確認金額後即可提名。`;
      return;
    }
    if (t.form?.id==='setup-form') {
      saveSettings(t.form);
      if (t.name==='mode') root.querySelector('#series-format').innerHTML=formatPicker();
      root.querySelector('#pool-summary').innerHTML=poolSummary();
      root.querySelector('#setup-pool-footer').textContent=selectedPlayers().length.toLocaleString('zh-TW');
      if (t.name==='draftMode') {
        const lots=t.form.elements.namedItem('lots');
        lots.disabled=boardDraft();
        lots.required=!boardDraft();
        lots.value=draftTicketLimit();
        root.querySelector('#draft-ticket-note').textContent=draftTicketNote();
        root.querySelector('#pool-options').innerHTML=poolOptions();
        root.querySelector('#pool-constraint').hidden=!boardDraft();
      }
      root.querySelector('#setup-lots-footer').textContent=draftTicketLimit();
      if (t.name.startsWith('park')) {
        const i=Number(t.name.at(-1)), park=parkBy(settings.teams[i].park);
        root.querySelector('#park-factors-'+i).innerHTML=parkFactors(park);
        root.querySelector('#park-name-'+i).textContent=park.name;
        root.querySelector('#park-'+i).innerHTML=setupPark(park);
      }
    } else if (t.dataset.tradeSeat!=null) {
      const i=Number(t.dataset.tradeSeat), id=Number(t.value);
      trade.lists[i]=t.checked?[...trade.lists[i],id]:trade.lists[i].filter(x=>x!==id);
      message='';render();
    } else if (t.name==='trade-from') {trade.from=Number(t.value);render();}
    else if (t.id==='edit-player') {playerEditor=Number(t.value);message='';render();}
    else if (phase==='lineup'&&t.dataset.bullpenPlayer!=null) {
      const i=Number(t.dataset.bullpenSeat), id=Number(t.dataset.bullpenPlayer), set=sets[i];
      const plan=set?.bullpen[id];
      if(!plan||!isHuman(i)||id===set.sp||id===set.bulk)return;
      if(t.type==='checkbox') {
        plan.ready=t.checked;
        if(!plan.ready&&set.closer===id)set.closer=null;
      } else if(plan.ready&&Object.hasOwn(E.bullpenGroups,t.value))plan.group=t.value;
      render();
    } else if (t.dataset.plan!=null) {
      const set=sets[Number(t.dataset.plan)], k=t.dataset.key;
      set[k]=k==='bat'||k==='pitch'?t.value:k==='roof'?t.value==='1':Number(t.value);
      if (k==='sp'||k==='bulk') {
        if (set.bulk===set.sp) set.bulk=null;
        if(set.closer===set.sp||set.closer===set.bulk)set.closer=null;
        render();
      }
      else if ((k==='roof'||k==='closer')&&phase==='lineup') render();
      else if (phase==='game') root.querySelectorAll(`[data-plan="${t.dataset.plan}"][data-key="${k}"]`).forEach(radio=>radio.checked=radio.value===t.value);
    } else if (t.dataset.lineup!=null) {
      const order=sets[Number(t.dataset.lineup)].lineup, index=Number(t.dataset.spot), id=Number(t.value);
      const row=order[index], other=order.find(x=>x.id===id);
      if (other) [row.pos,other.pos]=[other.pos,row.pos];
      else row.id=id;
      orderPick=null;
      render();
    }
  });
  root.addEventListener('click',event=>{
    const button=event.target.closest('button[data-task]');
    if (!button) return;
    if (nominationPending) return;
    const task=button.dataset.task;
    if (task==='result-scope') {
      if (phase==='result'&&resultScope!==button.dataset.scope) {
        resultScope=button.dataset.scope;
        root.querySelectorAll('[data-task="result-scope"]').forEach(control=>control.setAttribute('aria-pressed',String(control===button)));
        root.querySelector('#result-stats').innerHTML=resultStats();
      }
      return;
    }
    if (task==='replay-deal') {
      motion.deal(root.querySelector('[data-nomination]'));
      return;
    }
    if (task==='skip-nomination') {
      if (phase==='draft'&&isHuman(draft.nominator)&&E.canSkipNomination(draft)) {
        safe(()=>E.skipNomination(draft),{revealNomination:true,skippedNomination:true});
      }
      return;
    }
    if (task==='draft-position') {
      const seat=Number(button.dataset.seat), index=Number(button.dataset.spot);
      if (!isHuman(seat)||phase!=='draft') return;
      const form=root.querySelector('#bid-form');
      const amount=form?.elements.amount.value;
      const role=form?.querySelector('[name=role]:checked')?.value;
      const id=E.draftSlots(draft.teams[seat])[index]?.entry?.player.id;
      draftPositionNotice=null;
      if (draftPick?.seat!==seat) {
        if (id!=null) draftPick={seat,id};
      } else if (draftPick.id===id) {
        draftPick=null;
      } else {
        try {
          if(!E.moveDraftSlot(draft,seat,draftPick.id,index))throw Error('目前無法調整到這個位置。');
          draftPick=null;
        } catch (error) {
          draftPositionNotice={seat,text:error.message};
        }
      }
      render();
      if (amount!=null) root.querySelector('#bid-form').elements.amount.value=amount;
      if (role) {
        const input=root.querySelector(`#bid-form [name=role][value="${role}"]`);
        if (input) input.checked=true;
      }
      return;
    }
    if (task==='bump') {
      const entry=root.querySelector('#bid-form [name="amount"], #nominate-form [name="amount"]');
      if (entry) {entry.value=Math.min(Number(entry.max),draft.price+Number(button.dataset.add));entry.focus();}
      return;
    }
    const actions={
      editor:()=>{saveSettings(root.querySelector('#setup-form'));phase='editor';},
      'reset-setup':()=>{settings=structuredClone(baseSettings);},
      'close-editor':()=>{phase='setup';},
      restart:()=>{stop();phase='setup';},
      pass:()=>E.pass(draft),
      'trade-offer':offerTrade,
      'trade-filter':()=>{tradeFilters[Number(button.dataset.seat)]=button.dataset.kind;},
      'trade-clear':()=>{trade.lists=[[],[]];},
      'trade-accept':executeTrade,
      'trade-reject':()=>{trade.pending=false;trade.lists=[[],[]];trade.log.unshift('交易遭拒');},
      'series-start':enterSeries,
      'next-game':prepareLineup,
      'plan-team':()=>{plannedTeam=Number(button.dataset.seat);orderPick=null;},
      'reset-order':()=>{sets[plannedTeam].lineup=E.defaultLineup(teams[plannedTeam]);orderPick=null;},
      order:()=>{
        const target=Number(button.dataset.spot);
        if (orderPick==null) {orderPick=target;return;}
        const lineup=sets[plannedTeam].lineup;
        if (orderPick!==target) [lineup[orderPick],lineup[target]]=[lineup[target],lineup[orderPick]];
        orderPick=null;
      },
      'first-pitch':playScheduledGame,
      play:togglePlay,
      speed:()=>{
        speed=Number(button.dataset.ms);
        if (auto) {clearInterval(clock);startClock();}
      },
      'inspect-order':()=>{inspected=Number(button.dataset.seat);},
      step:()=>playOne(),
      half:()=>fastForward(false),
      finish:()=>fastForward(true),
      'pitch-change':()=>{if (!E.changePitcher(game,Number(get('pitch-change-choice')))) throw Error('目前無法換投。');},
      'pinch':()=>doSub('PH',Number(get('pinch-choice'))),
      'pinch-run':()=>doSub('PR',Number(get('pinch-run-choice')),Number(get('prbase'))),
      'def-sub':()=>doSub('DEF',Number(get('def-sub-choice')),get('defpos')),
      swap:()=>{const [a,b]=get('swap-choice').split('/'); E.swapPositions(game,game.field,a,b);},
      ibb:()=>playOne('ibb'),
      bunt:()=>playOne('bunt'),
      'prompt-change':()=>{
        if (!E.changePitcher(game,Number(get('prompt-change-choice')))) throw Error('目前無法換投。');
        closePrompt(true);
      },
      'prompt-keep':()=>closePrompt(false),
      steal:()=>E.steal(game,Number(button.dataset.base)),
    };
    if (actions[task]) safe(actions[task]);
  });
  render();
})();
