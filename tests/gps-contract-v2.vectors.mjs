// Proposed acceptance vectors only. No production imports, transport or credentials.
// Times are UTC epoch ms. Sample and grant labels are synthetic.
export const t = 1700000000000;
const period = (id, vehicle, from, to, driver) =>
  ({id, vehicle, from, to, driver, device:'D'});
export const timeline = [
  period('A1','A',t-1000,t,'before-SP3'),
  period('B1','B',t,t+1000,'after-SP3'),
  period('A2','A',t+1000,t+2000,'return')
];
// Driver labels represent already verified historical context, not a rule
// that device reassignment alone proves a driver handover.
export const a = {pointId:'p1',vehicleId:'A',assignmentId:'A1',observedAt:t-1,speed:0};
export const b = {pointId:'p2',vehicleId:'B',assignmentId:'B1',observedAt:t,speed:2};
const back = {...a,pointId:'p3',assignmentId:'A2',observedAt:t+1000};
const saved = {device:'D',sample:a};
const defaults = {device:'D',grant:'initial',authorized:true,periods:timeline,
  prior:null,currentAt:null,transaction:'committed',clientVersion:2};
const accepted = (vehicle,assignment,driver,current=true)=>({
  status:'accepted',historyWrites:1,currentWrites:Number(current),vehicle,assignment,driver,
  http:'2xx',delivery:'reply'
});
const first = accepted('A','A1','before-SP3');
const second = accepted('B','B1','after-SP3');
const duplicate = {...first,status:'duplicate',historyWrites:0,currentWrites:0};
const hold = {status:'hold',historyWrites:0,currentWrites:0,http:'non-2xx',delivery:'reply'};
const conflict = {...hold,http:409};
const vector = (name,sample,options,expected)=>({name,input:{...defaults,sample,...options},expected});
export const server = [
  vector('t-1 sent offline after return to A',a,{currentAt:t+1200},{...first,currentWrites:0}),
  vector('t selects B, never A1',b,{},second),
  vector('return to A is a new period',back,{},accepted('A','A2','return')),
  vector('wrong A period despite same vehicle',{...back,assignmentId:'A1'},{},conflict),
  vector('wrong vehicle at boundary',{...a,observedAt:t},{},conflict),
  vector('missing evidence',a,{periods:[]},hold),
  vector('gap at t',b,{periods:[timeline[0],timeline[2]]},hold),
  vector('overlap at t',b,{periods:[...timeline,period('X','A',t,t+1,'unknown')]},hold),
  vector('lost reply after commit',a,{dropReply:true},{...first,delivery:'timeout'}),
  vector('retry after lost reply',a,{prior:saved},duplicate),
  vector('changed content same device and ID',{...a,speed:1},{prior:saved},conflict),
  vector('reused ID after reassignment',{...b,pointId:a.pointId},{prior:saved},conflict),
  vector('rotated grant same device',a,{prior:saved,grant:'rotated'},duplicate),
  vector('revoked access even on retry',a,{prior:saved,authorized:false},hold),
  vector('different device cannot claim A1',a,{device:'other'},hold),
  vector('concurrent reassignment invalidates snapshot',b,{transaction:'assignment-conflict'},conflict),
  vector('rollback after tentative write',a,{transaction:'rolled-back'},hold),
  vector('legacy uniquely proven',{pointId:'p1',observedAt:t-1,speed:0},{clientVersion:1},first),
  vector('legacy retry with historical proof',{pointId:'p1',observedAt:t-1,speed:0},{clientVersion:1,prior:saved},duplicate),
  vector('legacy ambiguous cannot receive 2xx',{pointId:'p1',observedAt:t-1,speed:0},{clientVersion:1,periods:[]},hold)
];

// The version denotes confirmed capability, not a proposed new HTTP field.
// UTC ISO timestamps match the existing server representation.
export function receipt({pointId,vehicleId,assignmentId,observedAt},status='accepted') {
  return {ok:true,status,pointId,vehicleId,assignmentId,observedAt:new Date(observedAt).toISOString()};
}
const valid=receipt(a);
const reply=(name,ack,remove=false,version=2,http=200)=>({name,ack,version,http,remove});
export const client = [
  reply('accepted',valid,true),reply('confirmed duplicate',receipt(a,'duplicate'),true),
  reply('unknown capability',valid,false,3),reply('missing capability',valid,false,null),
  reply('legacy capability',valid,false,1),reply('HTTP conflict',valid,false,409),
  reply('no reply after commit',null,false,2,null),reply('empty receipt',{}),
  reply('receipt belongs to another queue item',receipt(b)),
  ...Object.keys(valid).flatMap(key=>{
    const missing={...valid};
    delete missing[key];
    return [reply('missing '+key,missing),reply('null '+key,{...valid,[key]:null}),
      reply('wrong '+key,{...valid,[key]:key==='ok'?false:'mismatch'})];
  })
];
// Each pair binds the sent sample to its response. Later items are assumed
// independently eligible. No scheduling or retry policy is changed here.
export const queueCases = [
  {name:'wrong ACK cannot remove a different pending item',events:[[a,receipt(b)]],remain:['p1','p2','p3']},
  {name:'partial confirmation',events:[[a,receipt(a)],[b,null],[back,receipt(back)]],remain:['p2']},
  {name:'blocked head survives later confirmations',events:[[a,null],[b,receipt(b)],[back,receipt(back)]],remain:['p1']},
  {name:'late duplicate cannot consume next',events:[[a,receipt(a)],[a,receipt(a,'duplicate')]],remain:['p2','p3']},
  {name:'malformed middle and late valid retry',events:[[a,receipt(a)],[b,{}],[back,receipt(back)],[b,receipt(b,'duplicate')]],remain:[]}
].map(v=>({...v,queue:[a,b,back]}));

// Independent synthetic timeline for QA-TEST-001. F and D may reuse a pointId.
const windows = [
  period('A1','A',t-60000,t+120000,'before-SP3'),
  {...period('C1','C',t-60000,t+120000,'other-driver'),device:'F'}
];
const original = {...a,observedAt:t,latitude:0,longitude:0};
const moved = {...original,latitude:1,longitude:1};
const other = {...moved,vehicleId:'C',assignmentId:'C1'};
const snapshot = {device:'D',sample:{...original}};
const stored = {periods:windows,prior:snapshot,currentAt:t,current:{...original}};
const third = accepted('C','C1','other-driver');
const otherDevice = {periods:windows,device:'F',grant:'second'};
server.push(
  vector('changed position and time inside A1',{...moved,observedAt:t+60000},stored,{
    ...conflict,historyAfter:[{...original}],currentAfter:{...original}
  }),
  vector('shared ID D first',original,{periods:windows},first),
  vector('shared ID F first',other,otherDevice,third),
  vector('shared ID D retry',{...original},stored,duplicate),
  vector('shared ID F retry',{...other},{
    ...otherDevice,prior:{device:'F',sample:{...other}},currentAt:t,current:{...other}
  },{...third,status:'duplicate',historyWrites:0,currentWrites:0}),
  vector('equal time distinct point',{...moved,pointId:'p-new'},{
    ...stored,prior:null,history:[{...original}]
  },{...first,currentWrites:0,currentAfter:{...original},historyAfter:[{...original},{...moved,pointId:'p-new'}]})
);
