const validPoint = point => {
  if(!point||typeof point!=='object'||Array.isArray(point))return false;
  const isCoordinate=value=>(typeof value==='number'||(typeof value==='string'&&value.trim()!==''))&&value!==null;
  if(!isCoordinate(point.latitude)||!isCoordinate(point.longitude))return false;
  const latitude=Number(point.latitude),longitude=Number(point.longitude);
  return Number.isFinite(latitude)&&Number.isFinite(longitude)
    &&Math.abs(latitude)<=90&&Math.abs(longitude)<=180;
};

const orientation=(a,b,c)=>{
  const value=(Number(b.longitude)-Number(a.longitude))*(Number(c.latitude)-Number(a.latitude))
    -(Number(b.latitude)-Number(a.latitude))*(Number(c.longitude)-Number(a.longitude));
  return Math.abs(value)<1e-12?0:Math.sign(value);
};

const pointOnSegment=(point,a,b)=>{
  if(orientation(a,b,point)!==0)return false;
  return Number(point.longitude)>=Math.min(Number(a.longitude),Number(b.longitude))-1e-12
    &&Number(point.longitude)<=Math.max(Number(a.longitude),Number(b.longitude))+1e-12
    &&Number(point.latitude)>=Math.min(Number(a.latitude),Number(b.latitude))-1e-12
    &&Number(point.latitude)<=Math.max(Number(a.latitude),Number(b.latitude))+1e-12;
};

const segmentsIntersect=(a,b,c,d)=>{
  const o1=orientation(a,b,c),o2=orientation(a,b,d),o3=orientation(c,d,a),o4=orientation(c,d,b);
  if(o1*o2<0&&o3*o4<0)return true;
  return (o1===0&&pointOnSegment(c,a,b))||(o2===0&&pointOnSegment(d,a,b))
    ||(o3===0&&pointOnSegment(a,c,d))||(o4===0&&pointOnSegment(b,c,d));
};

export function validateWarehouseBoundary(boundary){
  if(!Array.isArray(boundary)||boundary.length<3)return {valid:false,reason:'BOUNDARY_REQUIRES_THREE_POINTS'};
  if(!boundary.every(validPoint))return {valid:false,reason:'BOUNDARY_HAS_INVALID_COORDINATES'};
  const points=boundary.map(point=>({latitude:Number(point.latitude),longitude:Number(point.longitude)}));
  if(new Set(points.map(point=>point.latitude+','+point.longitude)).size<3)
    return {valid:false,reason:'BOUNDARY_REQUIRES_THREE_UNIQUE_POINTS'};
  let twiceArea=0;
  for(let i=0;i<points.length;i++){
    const current=points[i],next=points[(i+1)%points.length];
    twiceArea+=current.longitude*next.latitude-next.longitude*current.latitude;
  }
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length];
    for(let j=i+1;j<points.length;j++){
      if(j===i+1||(i===0&&j===points.length-1))continue;
      const c=points[j],d=points[(j+1)%points.length];
      if(segmentsIntersect(a,b,c,d))return {valid:false,reason:'BOUNDARY_SELF_INTERSECTS'};
    }
  }
  if(Math.abs(twiceArea)<1e-12)return {valid:false,reason:'BOUNDARY_AREA_TOO_SMALL'};
  return {valid:true,reason:null};
}

export function validateWarehouseGeoPayload(payload){
  if(!payload||typeof payload!=='object'||Array.isArray(payload))
    return {valid:false,reason:'INVALID_WAREHOUSE_PAYLOAD'};
  if(payload.warehouseGeo===undefined)return {valid:true,reason:null};
  const warehouseGeo=payload.warehouseGeo;
  if(!warehouseGeo||typeof warehouseGeo!=='object'||Array.isArray(warehouseGeo))
    return {valid:false,reason:'INVALID_WAREHOUSE_GEO'};
  for(const [name,warehouse] of Object.entries(warehouseGeo)){
    if(!warehouse||typeof warehouse!=='object'||Array.isArray(warehouse))
      return {valid:false,reason:'INVALID_WAREHOUSE_ENTRY',warehouse:name};
    if(warehouse.boundary===undefined||warehouse.boundary===null)continue;
    const result=validateWarehouseBoundary(warehouse.boundary);
    if(!result.valid)return {valid:false,reason:result.reason,warehouse:name};
  }
  return {valid:true,reason:null};
}
