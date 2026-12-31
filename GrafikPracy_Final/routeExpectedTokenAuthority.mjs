// Synchronous current expected-token snapshot for route admission only.
// No token persistence, logging, UI or change to legacy API behavior.
export function createRouteExpectedTokenAuthority(readStorage){
 if(typeof readStorage!=='function')throw Error('ROUTE_TOKEN_AUTHORITY_NOT_READY');
 let generation=0,pending=0,ordinal=0,value=null;
 const listeners=new Set();
 const update=next=>{if(value===next)return;value=next;for(const listener of listeners)try{listener();}catch{}};
 return Object.freeze({
  beginChange(){generation++;pending++;update(null);let ended=false;
   return ()=>{if(ended)return;ended=true;pending--;generation++;update(null);};
  },
  async read(){
   if(pending)return null;
   const epoch=generation,request=++ordinal;
   try{const raw=await readStorage();if(pending||epoch!==generation||request!==ordinal)return null;
    const next=typeof raw==='string'&&raw.length>0?raw:null;update(next);return next;
   }catch{if(!pending&&epoch===generation&&request===ordinal)update(null);return null;}
  },
  current:()=>pending?null:value,
  subscribe(listener){if(typeof listener!=='function')return ()=>{};listeners.add(listener);return ()=>listeners.delete(listener);}
 });
}
