import {evaluateTrackingPermissions,evaluateTrackingStart} from './locationLifecyclePolicy.js';

// Read-only eligibility. The caller must reload persisted intent and session
// after restart and check the native task before supplying running=false.
export function evaluateAutoStart(state={}) {
  const block = reason=>({ok:false,reason});
  if (state.platform !== 'android') return block('unsupported');
  if (state.stopped !== false) return block('stop-or-unknown');
  if (state.enabled !== true || state.consent !== true) return block('inactive');
  if (state.loggedIn !== true || state.role !== 'locator' || !state.sessionId) return block('session');
  if (state.running !== false) return block(state.running === true?'running':'task-unknown');
  if (state.assignmentVerified !== true || !String(state.assignmentVehicleId ?? '').trim()) {
    return block('assignment-unverified');
  }
  const start = evaluateTrackingStart({
    platform:state.platform,appActive:state.appActive === true,
    apiConfigured:state.apiConfigured === true,tokenPresent:state.tokenPresent === true,
    assignmentVehicleId:state.assignmentVehicleId
  });
  if (!start.ok) return start;
  if (state.androidStartAllowed !== true) return block('android-restricted');
  return evaluateTrackingPermissions({
    foreground:state.foreground,background:state.background,
    servicesEnabled:state.servicesEnabled === true
  });
}

// One instance per JS runtime. A reservation is not a native service.
// Keep it until the attempt settles, even if STOP invalidates it meanwhile.
export function createStartGate() {
  let pending = null;
  let cancelled = false;
  function valid(ticket,state) {
    return pending !== null && ticket === pending && !cancelled &&
      evaluateAutoStart(state).ok && ticket.sessionId === state.sessionId &&
      ticket.vehicleId === state.assignmentVehicleId;
  }
  return {
    reserve(state) {
      if (pending || !evaluateAutoStart(state).ok) return null;
      cancelled = false;
      pending = Object.freeze({sessionId:state.sessionId,vehicleId:state.assignmentVehicleId});
      return pending;
    },
    cancel() { cancelled = true; },
    valid,
    settle(ticket) {
      if (!pending || ticket !== pending) return false;
      pending = null;
      return true;
    }
  };
}
