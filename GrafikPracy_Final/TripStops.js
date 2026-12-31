import React, {useState} from 'react';
import {Linking, Platform, Text, TouchableOpacity, View} from 'react-native';
import * as Location from 'expo-location';

let pending=false, nextLookup=0;
const clock=value=>new Date(value).toLocaleString('pl-PL',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
const linkStyle={color:'#93c5fd',fontWeight:'700',paddingVertical:12};

function StopRow({stop,number,isCurrent}){
  const admitted=()=>{try{return isCurrent===undefined||isCurrent()===true;}catch{return false;}};
  const [address,setAddress]=useState(stop.label||stop.address||'');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const {latitude,longitude,accuracy}=stop;
  const coordinates=latitude.toFixed(5)+', '+longitude.toFixed(5);
  async function lookup(){
    if(!admitted())return;
    if(pending||Date.now()<nextLookup){setStatus('Spróbuj ponownie za chwilę.');return;}
    pending=true;
    setBusy(true);
    setStatus('');
    let timer;
    try{
      const permission=await Location.requestForegroundPermissionsAsync();
      if(!admitted())return;
      if(!permission.granted){setStatus('Adres niedostępny bez zgody na lokalizację.');return;}
      const [place]=await Promise.race([
        Location.reverseGeocodeAsync({latitude,longitude}),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),8000);})
      ]);
      if(!admitted())return;
      const street=[place?.street,accuracy<=20&&place?.streetNumber].filter(Boolean).join(' ');
      const label=[street,place?.district,place?.city||place?.subregion].filter(Boolean).join(', ');
      if(label)setAddress('W pobliżu: '+label);
      else setStatus('Adres niedostępny');
    }catch{if(admitted())setStatus('Adres niedostępny');}
    finally{clearTimeout(timer);pending=false;nextLookup=Date.now()+1000;setBusy(false);}
  }
  return <View style={{marginTop:10,padding:12,backgroundColor:'#182333',borderRadius:12}}>
    <Text style={{color:'#fcd34d',fontWeight:'800'}}>Postój {number} · {stop.estimated?'ok. ':''}{Math.floor(stop.durationSeconds/60)} min {stop.durationSeconds%60} s</Text>
    <Text style={{color:'#fff',marginVertical:5}}>{clock(stop.startedAt)} – {clock(stop.endedAt)}</Text>
    <Text selectable style={{color:'#e2e8f0'}}>{address||'Adres niedostępny'}{String.fromCharCode(10)}{coordinates} · ±{Math.ceil(accuracy)} m</Text>
    {stop.estimated?<Text style={{color:'#fcd34d'}}>Postój przybliżony na podstawie pomiarów GPS</Text>:null}
    {status?<Text style={{color:'#fecaca'}}>{status}</Text>:null}
    {!address&&Platform.OS==='android'?<TouchableOpacity accessibilityRole="button" disabled={busy} onPress={lookup}>
      <Text style={linkStyle}>{busy?'Wyszukiwanie…':'Sprawdź adres przez Androida'}</Text>
    </TouchableOpacity>:null}
    <TouchableOpacity accessibilityRole="link" onPress={()=>{if(admitted())return Linking.openURL('https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(coordinates)).catch(()=>{if(admitted())setStatus('Nie udało się otworzyć mapy.');});}}>
      <Text style={linkStyle}>Otwórz postój {number} w Mapach Google</Text>
    </TouchableOpacity>
  </View>;
}

export default function TripStops({stops,isCurrent}){
  if(!Array.isArray(stops))return null;
  return stops.map((s,i)=>
    <StopRow key={s.id+':'+s.startedAt+':'+s.latitude+':'+s.longitude} stop={s} number={i+1} isCurrent={isCurrent}/>);
}
