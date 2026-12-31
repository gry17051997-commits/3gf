"""Only synthetic debug package. No real GPS, account, API, credential or network."""
import hashlib, json, pathlib, subprocess, time
APP='com.example.threegfstopfixture'
OUT=pathlib.Path('evidence')
OUT.mkdir(exist_ok=True)
def adb(*args,check=True,timeout=30):
 r=subprocess.run(['adb',*args],capture_output=True,timeout=timeout)
 if check and r.returncode:
  raise AssertionError(f'adb {args!r}: rc={r.returncode} stderr={r.stderr.decode(errors="replace")[-500:]}')
 return r
def text(*args,**kwargs): return adb(*args,**kwargs).stdout.decode(errors='replace').strip()
def private(path,check=True):
 assert path in {'files/stop-fixture-failure.json','files/stop-fixture-phase1.json','files/stop-fixture-phase2.json','no_backup/gps-consent-v1','no_backup/fixture-config'}
 # exec-out combines remote cat errors with stdout on some Android versions.
 # File absence is proven via exit status of an explicit shell predicate, never
 # by interpreting arbitrary cat output as a fixture report.
 found=adb('shell','run-as',APP,'test','-f',path,check=False)
 if found.returncode!=0:
  if found.returncode==1 and not found.stdout.strip() and not found.stderr.strip():
   if check:raise AssertionError('missing fixture file '+path)
   return ''
  raise AssertionError(f'run-as file probe failed: {path} rc={found.returncode} stdout={found.stdout[-500:]!r} stderr={found.stderr[-500:]!r}')
 return text('exec-out','run-as',APP,'cat',path)
def pid(): return text('shell','pidof',APP,check=False)
def launch():
 output=text('shell','am','start','-W','-n',APP+'/.MainActivity',timeout=40)
 assert 'Error:' not in output and 'Exception' not in output, output
def poll(stage,timeout=70):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  fail=private('files/stop-fixture-failure.json',False)
  if fail: (OUT/'failure.json').write_text(fail);raise AssertionError(fail)
  raw=private('files/stop-fixture-phase'+str(stage)+'.json',False)
  if raw:
   report=json.loads(raw)
   assert report['phase']==stage and report['realNativeModule'] is True
   assert int(pid())==report['pid'], (pid(),report['pid'])
   (OUT/f'phase{stage}.json').write_text(raw)
   return report
  time.sleep(0.5)
 raise AssertionError('no actual native phase '+str(stage)+' report')
try:
 assert APP in text('shell','pm','path',APP)
 assert not private('files/stop-fixture-phase1.json',False), 'fresh install required'
 launch()
 a=poll(1)
 for required in ['cold ignores durable ACTIVE','drift latches off','drift restore no revival','rollback latches off','rollback restore no revival','cleanup fences START','STOP cannot release cleanup fence','fault STOP native stop proof','synthetic config write fails','both old durable proofs remain','both faults leave current process off']:
  assert required in a['checks'],required
 assert a['simulatedClock'] is True
 assert len(a['checks'])>=70
 before_native=private('no_backup/gps-consent-v1')
 before_config=private('no_backup/fixture-config')
 assert before_native==a['staleId'] and before_config==a['fixtureConfig']
 (OUT/'before-kill.json').write_text(json.dumps({'pid':a['pid'],'native':before_native,'config':json.loads(before_config)}))
 text('shell','am','force-stop',APP)
 deadline=time.monotonic()+15
 while pid() and time.monotonic()<deadline: time.sleep(0.25)
 assert not pid(),'fixture process must actually be gone'
 assert private('no_backup/gps-consent-v1')==before_native
 assert private('no_backup/fixture-config')==before_config
 launch()
 b=poll(2)
 assert b['pid']!=a['pid'] and b['priorId']==before_native and b['newId']!=before_native
 for required in ['relaunch sees prior ACTIVE bytes','relaunch fault obstacles intact','killed process new authority empty','fresh START still fails without durable proof','failed proof remains disabled with old bytes','remove only owned fixture fault nodes','new manual after actual process death explicit activation','final STOP durable STOP']:
  assert required in b['checks'],required
 assert private('no_backup/gps-consent-v1')=='STOP'
 assert private('no_backup/fixture-config')==before_config
 (OUT/'manifest.json').write_text(json.dumps({'actualNativeModule':True,'actualProcessDeath':True,'firstPid':a['pid'],'secondPid':b['pid'],'checks':len(a['checks'])+len(b['checks']),'clockDiscontinuity':'simulated fixture-only native fields','dualPersistenceFailure':'actual native AtomicFile + separate synthetic config AtomicFile, not production AsyncStorage','physicalGPS':False,'network':False},indent=2))
 print((OUT/'manifest.json').read_text())
except Exception:
 for name,args in [
  ('fixture-logcat.txt',('logcat','-d','-t','300','AndroidRuntime:E','ReactNativeJS:E','ReactNative:E','*:S')),
  ('fixture-pid.txt',('shell','pidof',APP)),
  ('fixture-screen.png',('exec-out','screencap','-p'))]:
  try:
   p=adb(*args,check=False);(OUT/name).write_bytes(p.stdout if name.endswith('.png') else p.stdout+b'\n'+p.stderr)
  except Exception:pass
 raise
