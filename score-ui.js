(function () {
  'use strict';
  const gameName='明德居鍵總對決';
  const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
  const phaseNames={setup:'設定',draft:'競標',trade:'交易',lineup:'賽前',game:'比賽',result:'結算'};
  const icons={
    team:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM7 4.5c5 3.5 5 11.5 0 15m10-15c-5 3.5-5 11.5 0 15',
    draft:'m8 3 8 8m-4-11 8 8M7 10l8-8M5 12l8 8m-10 1h10m2-7 6 6',
    lineup:'M2 5c4-2 7-1 10 1 3-2 6-3 10-1v14c-4-2-7-1-10 1-3-2-6-3-10-1Zm10 1v14M5 9l4 1m6 0 4-1M5 13l4 1m6 0 4-1',
    trade:'M3 8h17l-4-4m5 12H4l4 4',
    game:'M3 5h18v14H3zM7 2v5m10-5v5M6 10h4v5H6m8-5h4v5h-4z',
    menu:'M3 6h18m-18 6h18m-18 6h18M8 3v6m8 0v6M9 15v6',
    check:'m5 12 4 4L19 6',
    next:'m9 6 6 6-6 6',
  };
  const icon=name=>`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  const seat=i=>`<span class="seat seat-${i}" aria-hidden="true">${i===0?'A':'B'}</span>`;
  const section=(title,en='',extra='')=>`<header class="ledger-head"><h2>${title}${en?` <span lang="en">${escape(en)}</span>`:''}</h2>${extra}</header>`;
  const segment=(name,caption,choices,value,{attributes='',disabled=false}={})=>`<fieldset class="segment-field"><legend>${caption}</legend><div class="segments" style="--choices:${choices.length}">${choices.map(([id,label])=>`<label><input type="radio" name="${name}" value="${escape(id)}" ${String(id)===String(value)?'checked':''} ${disabled?'disabled':''} ${attributes}><span>${escape(label)}</span></label>`).join('')}</div></fieldset>`;
  const navStep=(key,phase)=>`<span ${key===phase?'aria-current="step"':''}>${phaseNames[key]}</span>`;
  const phaseRail=phase=>`<nav class="phase-rail" aria-label="比賽流程"><span class="rail-group">建隊進度</span>${['setup','draft','trade'].map(k=>navStep(k,phase)).join('')}<span class="rail-group series-rail">系列賽事</span>${['lineup','game','result'].map(k=>navStep(k,phase)).join('')}</nav>`;
  const introRail=phase=>`<nav class="intro-rail" aria-label="比賽流程">${[['setup','設定','Setup'],['draft','競標挑選','Auction'],['lineup','陣容配置','Lineup'],['game','開賽實況','Play']].map(([key,name,en],i)=>`<span class="intro-step" ${key===phase?'aria-current="step"':''}><b>0${i+1}</b><strong>${name}</strong><small lang="en">${en}</small></span>`).join('')}<span class="intro-edition">${icon('check')} MLB 2026</span></nav>`;
  function shell(phase,body) {
    if (phase==='setup') return `<div class="setup-sheet">${introRail(phase)}${body}</div>`;
    const routes=[['setup','team','球隊調度戰略室'],['draft','draft','球員競標大廳'],['lineup','lineup','計分紙與先發名冊'],['trade','trade','交易協商櫃檯'],['game','game','系列賽事記分板']];
    const current=phase==='result'?'game':phase==='editor'?'setup':phase;
    return `<header class="masthead">
      <div class="brand"><svg class="baseball-mark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M6 4.5c4 4.4 4 10.6 0 15m12-15c-4 4.4-4 10.6 0 15M6.2 7.8l3.4-.9m-2.5 5.1h3.4m-4.3 4.2 3.4.9m8.2-9.3-3.4-.9m2.5 5.1h-3.4m4.3 4.2-3.4.9"/></svg><strong>${gameName}</strong></div>
      ${phaseRail(phase)}
      <span class="season"><i></i>2026 球員池</span>
      <details class="top-menu"><summary>${icon('menu')} 選單</summary><button type="button" data-task="${phase==='editor'?'close-editor':'restart'}">回開賽設定</button></details>
    </header>
    <aside class="command-sidebar"><header><span>球團中樞</span><strong>指揮調度司令台</strong></header>
      <nav aria-label="目前遊戲階段">${routes.map(([key,img,title])=>`<span ${current===key?'aria-current="page"':''}>${icon(img)}${title}</span>`).join('')}</nav>
      <footer><span>STATUS</span><b>${phaseNames[phase]??phaseNames[current]}</b><progress value="${Math.max(1,Object.keys(phaseNames).indexOf(phase)+1)}" max="6" aria-label="比賽流程進度"></progress></footer>
    </aside><div class="workbench">${body}</div>`;
  }
  function prTone(pr) {
    if (!Number.isFinite(pr)) return '';
    if (pr>90) return 'pr-red';
    if (pr>75) return 'pr-orange';
    if (pr<10) return 'pr-blue';
    if (pr<25) return 'pr-green';
    return '';
  }
  globalThis.ScoreUI={gameName,escape,icon,seat,section,segment,shell,prTone};
})();
