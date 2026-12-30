import {gameRequest} from './rooms/service';

export default {
  fetch(request:Request,env:{DB:D1Database}){
    if(new URL(request.url).pathname==='/api')return gameRequest(request,env.DB);
    return new Response('Not found',{status:404});
  }
};
