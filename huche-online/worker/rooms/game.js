'use strict';
const randomInt = n => Math.floor(Math.random()*n);
import words from './words.json';
const uid = () => crypto.randomUUID();
const online = p => Date.now()-p.seen < 45000;
const shuffle = a => {
  a = [...a];
  for (let i=a.length-1; i>0; --i) {
    const j=randomInt(i+1);
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
};
function check(ok,message,status=400) {
  if (!ok) throw Object.assign(Error(message),{status});
}
function deal(r,swap=false) {
  if(!r.deck.length) r.deck=shuffle(words.map((_,i)=>i).filter(i=>i!==r.last));
  r.last=r.deck.pop();
  r.card=words[r.last];
  r.phase='read';
  r.dealId=uid();
  r.ready=[];
  r.index=0;
  if (swap) return;
  r.guesser=r.rotation[(r.round-1)%r.players.length];
  r.order=shuffle(r.rotation.filter(id=>id!==r.guesser));
  r.truth=r.order[randomInt(r.order.length)];
}
function view(r,me) {
  const v={
    me:me.id, code:r.code, host:r.host, version:r.version, phase:r.phase, laps:r.laps,
    players:r.players.map(({id,name,avatar,score,seen})=>({id,name,avatar,score,online:online({seen})})),
  };
  if (r.phase==='lobby') return v;
  const open=r.phase==='result';
  Object.assign(v,{dealId:r.dealId,round:r.round,total:r.rotation.length*r.laps,word:r.card[0],pinyin:r.card[1],
    guesser:r.guesser,order:r.order,index:r.index,ready:r.ready,
    role:me.id===r.guesser?'猜词人':me.id===r.truth?'知情人':'胡扯家'});
  if (open || me.id===r.truth) v.answer=r.card[2];
  if (r.phase==='talk') v.remaining=Math.max(0,Math.ceil((r.until-Date.now())/1000));
  if (open) Object.assign(v,{truth:r.truth,choice:r.choice,points:r.points});
  return v;
}
function act(r,b,seat) {
  const a=b.action;
  if (a==='join') {
    check(r,'没找到房间，请核对房间号');
    const existing=r.players.find(p=>p.seat===seat);
    if(existing){existing.seen=Date.now();return view(r,existing);}
    const name=typeof b.name==='string'?b.name.trim():'';
    check(name && [...name].length<=10 && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(name),'请填写 1 到 10 个字的昵称');
    check(r.phase==='lobby','这局已经开始，等房主回到大厅再加入吧');
    check(r.players.length<10,'房间已满，最多 10 人');
    check(!r.players.some(p=>p.name===name),'有人叫这个名字啦，换一个试试');
    let avatar=Number.isInteger(b.avatar)?Math.abs(b.avatar%10):0;
    while(r.players.some(p=>p.avatar===avatar)) avatar=(avatar+1)%10;
    const p={id:++r.serial,seat,name,avatar,score:0,seen:Date.now()};
    r.players.push(p);
    r.version++;
    return view(r,p);
  }
  const p=r?.players.find(p=>p.seat===seat);
  check(p,'座位已失效，房间可能已关闭或你已被移出',410);
  p.seen=Date.now();
  if (a==='sync') return view(r,p);
  check(b.version===r.version || (a==='ready'&&r.phase==='read'&&b.dealId===r.dealId),'房间状态已更新，请再试一次',409);
  const host=p.id===r.host;
  const needHost=()=>check(host,'只有房主能这样操作');
  const at=phase=>check(phase===r.phase,'操作不在当前环节');
  const reset=()=>{r.phase='lobby';r.players.forEach(q=>q.score=0)};
  switch(a) {
    case 'claim':
      check(!online(r.players.find(q=>q.id===r.host)),'房主还在线');
      r.host=p.id;
      break;
    case 'leave':
    case 'remove': {
      check(a==='leave'||r.players.some(q=>q.id===b.id),'玩家不在房间');
      if(a==='remove') {needHost();at('lobby');check(p.id!==b.id,'请使用退出房间');}
      const id=a==='leave'?p.id:b.id;
      r.players=r.players.filter(q=>q.id!==id);
      if (r.players.length && id===r.host) r.host=(r.players.find(online)||r.players[0]).id;
      reset();
      break;
    }
    case 'laps':
      needHost(); at('lobby'); check([1,2,3].includes(b.laps),'圈数无效');r.laps=b.laps;
      break;
    case 'start':
      needHost(); at('lobby');
      check(r.players.length>=3,'还需要凑齐 3 人');
      check(r.players.every(online),'有人掉线了，等对方回来或移出座位');
      r.rotation=shuffle(r.players.map(q=>q.id));r.round=1;deal(r);
      break;
    case 'swap':
      needHost(); at('read'); deal(r,true);
      break;
    case 'ready':
      at('read');
      check(b.dealId===r.dealId,'题目已更换，请重新看牌',409);
      if (!r.ready.includes(p.id)) r.ready.push(p.id);
      if (r.ready.length===r.players.length) {r.phase='talk';r.until=Date.now()+45000;}
      break;
    case 'done':
      at('talk'); check(host || p.id===r.order[r.index],'请等当前玩家说完');
      if (++r.index===r.order.length) r.phase='vote';
      else r.until=Date.now()+45000;
      break;
    case 'pick':
      at('vote');check(p.id===r.guesser && r.order.includes(b.id),'请由猜词人选择一位发言者');
      r.choice=b.id;
      r.points=b.id===r.truth?{[p.id]:2,[r.truth]:1}:{[b.id]:2};
      r.players.forEach(q=>q.score+=r.points[q.id]||0);
      r.phase='result';
      break;
    case 'next':
      needHost(); at('result'); check(r.round<r.rotation.length*r.laps,'本局已结束');
      r.round++;deal(r);
      break;
    case 'reset':
      needHost();reset();
      break;
    default:check(false,'没有这个操作');
  }
  r.version++;
  return a==='leave'?{left:true}:view(r,p);
}

function newRoom(code) {
  return {code,host:1,laps:1,version:0,serial:0,players:[],phase:'lobby',deck:[]};
}
export {act,newRoom};
