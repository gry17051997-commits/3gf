export function createLocationOptions(accuracyHigh) {
  return {
    accuracy:accuracyHigh,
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
  };
}
