import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocationOptions} from '../locationOptions.js';

test('location options preserve high accuracy and continuous background sampling',()=>{
  const options=createLocationOptions('high');
  assert.deepEqual(options,{
    accuracy:'high',
    timeInterval:10000,
    distanceInterval:0,
    deferredUpdatesInterval:0,
    deferredUpdatesDistance:0,
    pausesUpdatesAutomatically:false,
    showsBackgroundLocationIndicator:true,
    foregroundService:{
      notificationTitle:'Grafik Pracy • GPS aktywny',
      notificationBody:'Lokalizacja auta jest udostępniana również przy zablokowanym ekranie.',
      notificationColor:'#467ff1',
      killServiceOnDestroy:false
    }
  });
});
