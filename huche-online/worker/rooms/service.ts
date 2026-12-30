import {act,newRoom} from './game.js';

const TTL=6*3600*1000;
const respond=(data:unknown,status=200)=>Response.json(data,{status,headers:{
  "Cache-Control":"private, no-store, max-age=0",
  "X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin"
}});
const error=(message:string,status=400)=>respond({error:message},status);
type Row={revision:string,payload:string};
type Player={seat:string,seen:number};

export async function gameRequest(request:Request,db?:D1Database) {
  const fromPages=request.headers.get('Origin')==='https://lieliexi.github.io';
  if(request.method==='OPTIONS'&&fromPages){
    return new Response(null,{status:204,headers:{
      'Access-Control-Allow-Origin':'https://lieliexi.github.io',
      'Access-Control-Allow-Headers':'Content-Type',
      'Access-Control-Allow-Methods':'POST',
      'Access-Control-Max-Age':'3600','Vary':'Origin'
    }});
  }
  if(!fromPages&&request.headers.get('sec-fetch-site')==='cross-site')return error('请从游戏页面进入',403);
  const response=await processMove(request,db);
  if(fromPages)response.headers.set('Access-Control-Allow-Origin','https://lieliexi.github.io');
  response.headers.set('Vary','Origin');
  return response;
}
async function processMove(request:Request,db?:D1Database) {
  if(!db)return error('房间服务暂时不可用',503);
  if(request.method!=='POST'||!request.headers.get('content-type')?.startsWith('application/json'))return error('请求格式错误',405);
  if(Number(request.headers.get('content-length'))>2048)return error('内容太长',413);
  try{
    const input=await request.text();
    if(input.length>2048)return error('内容太长',413);
    const b=JSON.parse(input);
    if(!b||typeof b.action!=='string')return error('无效操作');
    const create=b.action==='create',join=b.action==='join';
    if(!create&&(typeof b.code!=='string'||!/^\d{6}$/.test(b.code)))return error('请输入六位房间号');
    const seat=create||join?crypto.randomUUID():b.token;
    if(typeof seat!=='string'||seat.length!==36)return error('座位已失效，请重新进房',410);
    if(create){
      await db.prepare('DELETE FROM rooms WHERE code IN (SELECT code FROM rooms WHERE expires <= ? LIMIT 100)').bind(Date.now()).run();
    }
    // Retry concurrent joins and ready actions against the newest D1 snapshot.
    // The storage revision also covers heartbeats, independent of game version.
    for(let attempt=0;attempt<12;attempt++){
      const now=Date.now();
      const code=create?String(100000+crypto.getRandomValues(new Uint32Array(1))[0]%900000):b.code;
      const row=create?null:await db.prepare('SELECT revision,payload FROM rooms WHERE code=? AND expires>?').bind(code,now).first<Row>();
      if(!create&&!row)return error('房间已关闭或过期，请核对房间号',join?404:410);
      const room=row?JSON.parse(row.payload):newRoom(code);
      const seen=room.players.find((p:Player)=>p.seat===seat)?.seen||0;
      const result=act(room,create?{...b,action:'join'}:b,seat);
      if(b.action==='sync'&&now-seen<16000)return respond(result);
      const expires=now+TTL;
      const revision=crypto.randomUUID();
      let mutation;
      if(!row){
        mutation=db.prepare('INSERT OR IGNORE INTO rooms (code,payload,revision,expires) VALUES (?,?,?,?)')
          .bind(code,JSON.stringify(room),revision,expires);
      }else if(!room.players.length){
        mutation=db.prepare('DELETE FROM rooms WHERE code=? AND revision=?').bind(code,row.revision);
      }else{
        mutation=db.prepare('UPDATE rooms SET payload=?,revision=?,expires=? WHERE code=? AND revision=?')
          .bind(JSON.stringify(room),revision,expires,code,row.revision);
      }
      if((await mutation.run()).meta.changes===1){
        return respond(create||join?{...result,token:seat}:result);
      }
    }
    return error('大家同时操作了，请重试',409);
  }catch(err){
    if(err instanceof Error&&'status' in err&&typeof err.status==='number'&&[400,409,410].includes(err.status))return error(err.message,err.status);
    if(err instanceof SyntaxError)return error('请求格式有误');
    return error('暂时无法连接房间，请重试',503);
  }
}
