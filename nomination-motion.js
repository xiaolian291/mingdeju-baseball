(function () {
  'use strict';

  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  const easing='cubic-bezier(.16, 1, .3, 1)';
  const deals=new WeakMap();
  const enabled=()=>!reducedMotion.matches&&!document.hidden&&typeof Element.prototype.animate==='function';

  function hand(board) {
    return [...board.querySelectorAll('.nominate-card')];
  }

  function stopDeal(board) {
    for (const track of deals.get(board)??[]) track.cancel();
    deals.delete(board);
  }

  function move(card, rack, scale, angle) {
    const pile=rack.querySelector('i').getBoundingClientRect();
    const frame=card.getBoundingClientRect();
    const dx=pile.left+pile.width/2-frame.left-frame.width/2;
    const dy=pile.top+pile.height/2-frame.top-frame.height/2;
    return `translate(${dx}px, ${dy}px) rotate(${angle}deg) scale(${scale})`;
  }

  function deal(board) {
    if (!board) return;
    stopDeal(board);
    if (!enabled()) {
      delete board.dataset.motion;
      return;
    }
    const deck=board.querySelector('[data-deck]');
    const hold=board.querySelector('[data-hold]');
    board.dataset.motion='dealing';
    const tracks=hand(board).map((card,index)=>card.animate([
      {transform:move(card,card.dataset.source==='hold'?hold:deck,.14,-8),opacity:0},
      {opacity:1,offset:.55},
      {transform:'none',opacity:1},
    ],{duration:355,delay:index*80,easing,fill:'backwards'}));
    deals.set(board,tracks);
    Promise.allSettled(tracks.map(track=>track.finished)).then(()=>{
      if (deals.get(board)===tracks) {
        deals.delete(board);
        delete board.dataset.motion;
      }
    });
  }

  function select(card) {
    if (!enabled()) return;
    const stamp=card.querySelector('.pick-stamp');
    if (!stamp) return;
    for (const track of stamp.getAnimations()) track.cancel();
    stamp.animate([{transform:'scale(.91) rotate(-5deg)'},{transform:'none'}],{duration:150,easing});
  }

  async function collect(board,picked) {
    stopDeal(board);
    const cards=hand(board);
    const skipped=picked==null;
    const destination=board.querySelector(skipped?'[data-deck]':'[data-hold]');
    const count=cards.filter(card=>card.dataset.player!==String(picked)).length;
    board.dataset.motion='collecting';
    board.setAttribute('aria-busy','true');
    const form=board.querySelector('form');
    if (form) form.inert=true;
    board.querySelector('[data-task="replay-deal"]').disabled=true;
    const status=board.querySelector(skipped?'[data-deck-status]':'[data-hold-count]');
    status.textContent=skipped?`${count} 張放回牌底`:count?`${count} 張候選收回`:'本輪無剩餘候選';
    for (const card of cards) card.dataset.outcome=card.dataset.player===String(picked)?'chosen':'returning';
    if (!enabled()) return;

    let rest=0;
    const tracks=cards.map(card=>card.dataset.outcome==='chosen'
      ?card.animate([{transform:'none'},{transform:'translateY(-3px)'}],{duration:145,easing,fill:'forwards'})
      :card.animate([
        {transform:'none',opacity:1},
        {opacity:.9,offset:.28},
        {transform:move(card,destination,.13,8),opacity:0},
      ],{duration:305,delay:(rest++)*45,easing,fill:'forwards'}));
    let timer;
    const onReduce=()=>{for (const track of tracks) track.cancel();};
    reducedMotion.addEventListener('change',onReduce,{once:true});
    try {
      await Promise.race([Promise.allSettled(tracks.map(track=>track.finished)),new Promise(resolve=>{timer=setTimeout(resolve,410);})]);
    } finally {
      clearTimeout(timer);
      reducedMotion.removeEventListener('change',onReduce);
    }
  }

  globalThis.NominationMotion={deal,select,collect,enabled};
})();
