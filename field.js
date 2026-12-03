(function () {
  const foulAngle=Math.PI/4;
  const basepath=90;

  // The fence the engine plays (walls.js: distance every 5° fitted to Savant's Home Run Tracker, wall height every 10°);
  // the five posted distances (park.fence) are only labels.
  const knotAt=(knots,a)=>{if (a<=knots[0][0]) return knots[0][1];for (let i=1;i<knots.length;i++) if (a<=knots[i][0]) {const [x0,y0]=knots[i-1],[x1,y1]=knots[i];return x1===x0?y1:y0+(y1-y0)*(a-x0)/(x1-x0);}return knots[knots.length-1][1];};
  function profileOf(park) {
    const W=globalThis.MLB_WALLS, own=park?.id==null?W?.neutral:W?.parks?.[park.id];
    if (!own||own.fence?.length!==19) return null;
    return {fence:own.fence,wall:own.fence.map((_,i)=>knotAt(own.wall,-45+5*i))};
  }
  function wallZones(park) {
    const p=profileOf(park); if (!p) return null;
    // effective wall height straightaway left (-35°), centre (0°) and right (+35°)
    const at=a=>Math.round(p.wall[Math.round((a+45)/5)]);
    return {LF:at(-35),CF:at(0),RF:at(35)};
  }
  function fieldLayout(width, height, distances, profile=null) {
    const home=[width/2,height-25];
    const angles=distances.map((_,i)=>(i-2)*foulAngle/2);
    const outlineAngles=profile?profile.fence.map((_,i)=>(-45+5*i)*Math.PI/180):angles;
    const outlineFeet=profile?profile.fence:distances;
    const along=angle=>{if (!profile) return null;const x=(angle*180/Math.PI+45)/5,i=Math.min(17,Math.max(0,Math.floor(x))),f=x-i;return profile.fence[i]*(1-f)+profile.fence[i+1]*f;};
    const all=[...outlineFeet.map((feet,i)=>[outlineAngles[i],feet]),...distances.map((feet,i)=>[angles[i],profile?along(angles[i]):feet])];
    const widest=Math.max(...all.map(([a,feet])=>Math.abs(Math.sin(a)*feet)));
    const deepest=Math.max(...all.map(([a,feet])=>Math.cos(a)*feet));
    const scale=Math.min((home[0]-37)/widest,(home[1]-40)/deepest);
    const point=(angle,feet)=>[home[0]+Math.sin(angle)*feet*scale,home[1]-Math.cos(angle)*feet*scale];
    const bases=[point(foulAngle,basepath),point(0,basepath*Math.SQRT2),point(-foulAngle,basepath)];
    // label anchors sit on the drawn fence
    const fence=distances.map((feet,i)=>point(angles[i],profile?along(angles[i]):feet));
    const outline=outlineFeet.map((feet,i)=>point(outlineAngles[i],feet));
    return {home,scale,point,bases,fence,outline,walls:profile?.wall??null,rubber:point(0,60.5),mound:point(0,59)};
  }

  function draw(canvas, park, game) {
    if (!canvas||!park) return;
    const c=canvas.getContext('2d'), w=canvas.width, h=canvas.height;
    const {home,scale,point,bases,fence,outline,walls,rubber,mound}=fieldLayout(w,h,park.fence,profileOf(park));
    const [x,y]=home;
    const path=(vertices,close=false)=>{
      c.beginPath();
      c.moveTo(...vertices[0]);
      vertices.slice(1).forEach(vertex=>c.lineTo(...vertex));
      if (close) c.closePath();
    };
    const disk=(center,radius,color)=>{
      c.beginPath();c.arc(...center,radius,0,2*Math.PI);c.fillStyle=color;c.fill();
    };

    c.fillStyle='#fcf8eb';c.fillRect(0,0,w,h);
    c.save();
    path([home,...outline],true);c.fillStyle='#e8ece0';c.fill();c.clip();
    c.strokeStyle='#bfc6b5';c.lineWidth=1;c.setLineDash([4,5]);
    c.fillStyle='#586956';c.font='600 14px "Barlow Score", sans-serif';
    for (const feet of [150,250,350]) {
      c.beginPath();c.arc(x,y,feet*scale,-3*Math.PI/4,-Math.PI/4);c.stroke();
      c.fillText(`${feet} ft`,...point(Math.PI/5,feet+6));
    }
    c.restore();
    path(outline);c.strokeStyle='#354738';c.lineWidth=3;c.stroke();
    // walls 14 ft and taller drawn solid, thicker with height
    if (walls) for (let i=0;i<outline.length-1;i++) {
      const tall=(walls[i]+walls[i+1])/2;
      if (tall<14) continue;
      path([outline[i],outline[i+1]]);c.strokeStyle='#803523';c.lineWidth=2+(tall-8)/5;c.stroke();
    }
    path([home,...bases],true);c.fillStyle='#eee1c7';c.fill();
    path([bases[0],bases[1],bases[2]]);c.strokeStyle='#a48c67';c.lineWidth=1.5;c.stroke();
    path([outline[0],home,outline.at(-1)]);c.strokeStyle='#9b8968';c.lineWidth=1.6;c.stroke();
    disk(mound,10*scale,'#fbf0d7');c.strokeStyle='#a48c67';c.lineWidth=1;c.stroke();
    c.fillStyle='#473b2b';c.fillRect(rubber[0]-3,rubber[1]-.7,6,1.4);

    const trails=game?.plays.filter(play=>play.ball&&play.inning===game.inning&&play.i===1-game.field)||[];
    const latest=trails.at(-1);
    const marks={hit:{color:'#216259',dash:[]},out:{color:'#655a4c',dash:[7,5]},other:{color:'#915b2c',dash:[2,5]}};
    for (const play of trails) {
      const {ball}=play;
      const angle=ball.spray!=null?ball.spray*Math.PI/180:[-Math.PI/6,0,Math.PI/6][ball.dir];
      const distance=ball.range;
      if (!Number.isFinite(distance)||!Number.isFinite(angle)) continue;
      const maxFeet=(home[1]-17)/(scale*Math.cos(angle));
      const end=point(angle,Math.min(maxFeet,Math.max(24,distance)));
      const current=play===latest;
      const mark=marks[GameScorebook.playKind(play)];
      path([home,end]);
      c.strokeStyle=mark.color;c.lineWidth=current?3.2:2;
      c.setLineDash(mark.dash);c.stroke();c.setLineDash([]);
      if (current) {disk(end,6.5,'#fcf8eb');c.strokeStyle=mark.color;c.lineWidth=2;c.stroke();}
      disk(end,current?3.4:2.8,mark.color);
    }

    bases.forEach(([bx,by],i)=>{
      const occupied=!!game?.bases[i];
      if (occupied) {
        disk([bx,by],10,'#fcf8eb');
        c.strokeStyle='#803523';c.lineWidth=1.4;c.stroke();
      }
      path([[bx,by-4.4],[bx+4.4,by],[bx,by+4.4],[bx-4.4,by]],true);
      c.fillStyle=occupied?'#803523':'#fcf8eb';c.fill();
      c.strokeStyle='#65513d';c.lineWidth=1.4;c.stroke();
    });
    path([[x,y],[x-4.5,y-4.5],[x-4.5,y-8],[x+4.5,y-8],[x+4.5,y-4.5]],true);
    c.fillStyle='#30291f';c.fill();

    c.font='700 19px "Barlow Score", sans-serif';c.textAlign='center';c.fillStyle='#405043';
    fence.forEach(([fx,fy],i)=>c.fillText(`${park.fence[i]} ft`,fx+(i-2)*7,fy-11));
    c.font='600 13px "Barlow Score", sans-serif';c.fillStyle='#65513d';
    bases.forEach(([bx,by],i)=>c.fillText(['1B','2B','3B'][i],bx+[15,0,-14][i],by+(i===1?-12:5)));
  }

  globalThis.ScoreField={fieldLayout,profileOf,wallZones,draw};
})();
