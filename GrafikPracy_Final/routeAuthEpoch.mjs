// Route history admission evidence only; never alters login/logout/GPS state.
// Cached profile is not evidence. No token, email, password, or persistence.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const roles=['admin','employee','locator','guest'];
export function createRouteAuthEpoch(){
 let epoch=0,profile=null;
 const begin=()=>{epoch++;profile=null;return epoch;};
 const invalidate=expected=>{if(expected===undefined||expected===epoch)begin();};
 const confirm=(lease,user)=>{
  if(lease!==epoch||epoch<=0)return false;
  if(!uuid(user?.uid)||!roles.includes(user?.role)||user.disabled!==false){profile=null;return false;}
  if(profile&&(profile.actorId!==user.uid||profile.role!==user.role)){profile=null;return false;}
  profile=Object.freeze({actorId:user.uid,role:user.role});return true;
 };
 const snapshot=()=>Object.freeze({epoch,verified:profile!==null,actorId:profile?.actorId??null,role:profile?.role??null});
 return Object.freeze({begin,invalidate,confirm,snapshot});
}
