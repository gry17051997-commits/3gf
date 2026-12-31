import React,{useCallback,useLayoutEffect,useRef,useState} from 'react';

// Only the committed selected fix is sent to the same-origin srcdoc helpers.
// The native WebView has its own existing marker bridge.
function coordinate(value,limit){
  if(typeof value!=='number'&&(typeof value!=='string'||!value.trim()))return null;
  const number=Number(value);
  return Number.isFinite(number)&&Math.abs(number)<=limit?number:null;
}
export default function WebLiveVehicleMap({html,latitude,longitude}){
  const frameRef=useRef(null);
  const loadedFrameRef=useRef(null);
  const currentFixRef=useRef(null);
  const [status,setStatus]=useState('loading');
  const syncCurrent=useCallback(frame=>{
    if(!frame||frame!==frameRef.current||frame!==loadedFrameRef.current)return;
    try{
      const map=frame.contentWindow;
      if(!map||typeof map.setVehiclePoint!=='function'||typeof map.clearVehiclePoint!=='function')throw new Error('MAP_UNAVAILABLE');
      const fix=currentFixRef.current;
      if(!fix)map.clearVehiclePoint();
      else map.setVehiclePoint(fix.latitude,fix.longitude);
      setStatus('ready');
    }catch{
      // Do not display a potentially stale marker after a failed bridge call.
      setStatus('unavailable');
    }
  },[]);
  const attachFrame=useCallback(frame=>{
    frameRef.current=frame;
    loadedFrameRef.current=null;
    if(frame)setStatus('loading');
  },[]);
  const lat=coordinate(latitude,90),lon=coordinate(longitude,180);
  useLayoutEffect(()=>{
    currentFixRef.current=lat!==null&&lon!==null?{latitude:lat,longitude:lon}:null;
    syncCurrent(frameRef.current);
  },[lat,lon,syncCurrent]);
  const handleLoad=useCallback(event=>{
    const frame=event.currentTarget;
    if(!frame||frame!==frameRef.current)return;
    loadedFrameRef.current=frame;
    syncCurrent(frame);
  },[syncCurrent]);
  const handleError=useCallback(event=>{
    if(event.currentTarget!==frameRef.current)return;
    loadedFrameRef.current=null;
    setStatus('unavailable');
  },[]);
  return <div style={{width:'100%',height:'100%',position:'relative'}}>
    <iframe title="Mapa 3gf" srcDoc={html} ref={attachFrame} onLoad={handleLoad} onError={handleError}
      style={{width:'100%',height:'100%',border:0,visibility:status==='ready'?'visible':'hidden'}}/>
    {status!=='ready'?<div role="status" style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',color:'#91a0b4'}}>
      {status==='loading'?'Ładowanie mapy…':'Mapa chwilowo niedostępna.'}
    </div>:null}
  </div>;
}
