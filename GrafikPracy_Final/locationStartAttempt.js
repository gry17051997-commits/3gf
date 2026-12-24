import {createStartGate} from './locationAutoStartDecision.js';

// Isolated model only. One lock per loaded module, not across native processes.
// Invalidate synchronously on STOP or other revocation, before persisting it.
const gate = createStartGate();
let busy = false;
let revision = 0;

export function invalidateStartAttempt() {
  revision++;
  gate.cancel();
}

// getState is a synchronous snapshot of live permissions and session.
// Never trust cached values of stopped/running from that snapshot.
export async function attemptStart({getState,readStopped,readRunning,simulateStart}) {
  if (busy) return 'busy';
  busy = true;
  const initialRevision = revision;
  let ticket;
  try {
    const initial = {...getState()};
    const sessionId = initial.sessionId;
    const vehicleId = initial.assignmentVehicleId;
    if (typeof sessionId !== 'string' || !sessionId.trim() ||
        typeof vehicleId !== 'string' || !vehicleId.trim()) return 'blocked';

    async function readGuards() {
      const running = await readRunning();
      // Read persistent intent last, including after a slow native query.
      const stopped = await readStopped();
      return {running,stopped};
    }

    const first = await readGuards();
    if (revision !== initialRevision) return 'cancelled';
    ticket = gate.reserve({...initial,...first});
    if (!ticket) return 'blocked';

    const last = await readGuards();
    const live = getState();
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
