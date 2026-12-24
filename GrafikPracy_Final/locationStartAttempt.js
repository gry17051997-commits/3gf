import {createStartGate,evaluateAutoStart} from './locationAutoStartDecision.js';

// Isolated model only. One lock per loaded module, not across native processes.
// Invalidate synchronously on STOP or other revocation, before persisting it.
const gate = createStartGate();
let busy = false;
let revision = 0;
let blocked = false;
let resumeSequence = 0;
let stopWrites = 0;

export function invalidateStartAttempt() {
  blocked = true;
  revision++;
  gate.cancel();
}

function revoked(state) {
  return state.loggedIn === false || state.enabled === false || state.consent === false ||
    state.foreground === 'denied' || state.background === 'denied';
}

// Only a user action can enter this path. The injected writer must commit
// conditionally against the STOP revision and acknowledge that exact request.
// This model cannot provide atomic persistence across native processes.
export async function confirmResume({explicit,getState,readStopped,readRunning,writeResume}) {
  if (!blocked || busy || stopWrites || explicit !== true) return false;
  busy = true;
  const epoch = revision;
  try {
    const initial = {...getState()};
    const {sessionId,assignmentVehicleId} = initial;
    if (typeof sessionId !== 'string' || !sessionId.trim() ||
        typeof assignmentVehicleId !== 'string' || !assignmentVehicleId.trim()) return false;
    const eligible = state => state.sessionId === sessionId &&
      state.assignmentVehicleId === assignmentVehicleId &&
      evaluateAutoStart({...state,stopped:false,running:false}).ok;
    if (!eligible(initial) || await readRunning() !== false ||
        !eligible(getState()) || revision !== epoch) return false;
    const request = Object.freeze({sessionId,assignmentVehicleId,revision:epoch,
      requestId:++resumeSequence,stopped:false});
    const ack = await writeResume(request);
    if (revision !== epoch || ack?.committed !== true ||
        !Object.keys(request).every(key=>ack[key] === request[key])) return false;
    if (await readRunning() !== false || await readStopped() !== false ||
        !eligible(getState()) || revision !== epoch) return false;
    blocked = false;
    return true;
  } catch {
    return false;
  } finally {
    busy = false;
  }
}

// Invalidate before invoking storage, even if the write rejects or stalls.
export async function requestStop(writeStopped) {
  invalidateStartAttempt();
  stopWrites++;
  try {
    return await writeStopped({stopped:true,revision});
  } finally {
    stopWrites--;
  }
}

// getState is a synchronous snapshot of live permissions and session.
// Never trust cached values of stopped/running from that snapshot.
export async function attemptStart({getState,readStopped,readRunning,simulateStart}) {
  if (busy) return 'busy';
  if (blocked) return 'blocked';
  busy = true;
  const initialRevision = revision;
  let ticket;
  try {
    const initial = {...getState()};
    if (revoked(initial)) {
      invalidateStartAttempt();
      return 'blocked';
    }
    const sessionId = initial.sessionId;
    const vehicleId = initial.assignmentVehicleId;
    if (typeof sessionId !== 'string' || !sessionId.trim() ||
        typeof vehicleId !== 'string' || !vehicleId.trim()) return 'blocked';

    async function readGuards() {
      const running = await readRunning();
      // Read persistent intent last, including after a slow native query.
      const stopped = await readStopped();
      if (stopped === true) invalidateStartAttempt();
      return {running,stopped};
    }

    const first = await readGuards();
    if (first.stopped === true) return 'blocked';
    if (revision !== initialRevision) return 'cancelled';
    ticket = gate.reserve({...initial,...first});
    if (!ticket) return 'blocked';

    const last = await readGuards();
    const live = getState();
    if (revoked(live)) invalidateStartAttempt();
    if (revision !== initialRevision || !gate.valid(ticket,{...live,...last})) return 'cancelled';

    // No await between the final check and dispatch. Cancellation after
    // dispatch cannot undo a native operation that has already started.
    try {
      await simulateStart();
      return revision === initialRevision ? 'started' : 'invalidated-after-dispatch';
    } catch {
      return 'start-failed';
    }
  } catch {
    return 'read-failed';
  } finally {
    if (ticket) gate.settle(ticket);
    busy = false;
  }
}
