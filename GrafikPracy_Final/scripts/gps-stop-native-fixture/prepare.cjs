// Disposable exact-source QA, never copy production configuration or credentials.
const fs=require('fs'),path=require('path'),cp=require('child_process');
const root=path.resolve(__dirname,'../..'),fixture=path.resolve(process.argv[2]||'');
if(!process.argv[2]||!fixture.startsWith(root+path.sep)||fs.existsSync(fixture))throw Error('Use a new fixture directory within checkout app');
const blobs={
  "modules/gps-stop-store/android/build.gradle": "db96f0bd2a037f701fe9ae09ac70e6897a510793",
  "modules/gps-stop-store/expo-module.config.json": "916c25c7dc71800a768597bb01a3a1706057a2ee",
  "modules/gps-stop-store/android/src/main/AndroidManifest.xml": "94cbbcfc396aca20240417158bac4d52ba4e1a14",
  "modules/gps-stop-store/android/src/main/java/expo/modules/gpsstopstore/GpsStopStoreModule.kt": "04e6258336c7778363fa1cbeeec4b9887d23cd78"
};
const hash=p=>cp.execFileSync('git',['hash-object',p],{encoding:'utf8'}).trim();
for(const [file,expected] of Object.entries(blobs))if(hash(path.join(root,file))!==expected)throw Error('Exact source pin mismatch: '+file);
fs.mkdirSync(fixture);
for(const [file,expected] of Object.entries(blobs)){
 const target=path.join(fixture,file);
 fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(root,file),target);
 if(hash(target)!==expected)throw Error('Fixture source copy mismatch: '+file);
}
for(const file of ['App.js','index.js','app.json','check_android.py'])fs.copyFileSync(path.join(__dirname,file),path.join(fixture,file));
fs.cpSync(path.join(__dirname,'fixture-probe'),path.join(fixture,'modules/fixture-probe'),{recursive:true});
const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
const deps=Object.fromEntries(['expo','react','react-native'].map(name=>[name,pkg.dependencies[name]]));
deps['expo-modules-core']=JSON.parse(fs.readFileSync(path.join(root,'node_modules/expo-modules-core/package.json'),'utf8')).version;
fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({name:'threegf-stop-fixture',version:'1.0.0',private:true,main:'index.js',dependencies:deps},null,2));
fs.symlinkSync(path.join(root,'node_modules'),path.join(fixture,'node_modules'),'dir');
fs.mkdirSync(path.join(fixture,'evidence'));
fs.writeFileSync(path.join(fixture,'evidence','source-pin.json'),JSON.stringify({candidate:'6df749995252c51266e26d9d8f6910be2a63cba4',blobs},null,2));
console.log('Prepared byte-identical actual GpsStopStore module in disposable package.');
