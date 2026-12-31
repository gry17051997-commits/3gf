import AsyncStorage from '@react-native-async-storage/async-storage';
import {API_BASE_URL,apiRouteExpectedToken,apiRouteCurrentToken,apiRouteTokenGeneration} from './apiClient';
import {activityClock} from './historyEvidence.js';
import {PROJECTED_ROUTE_READ_ENABLED} from './routeReadTransport.mjs';
import {getMountedRouteReadRuntime} from './routeMountedReadRuntime.mjs';
// Lazily initialized, one actual AsyncStorage owner in this JS runtime.
// The feature flag remains false; no actual GET occurs by default.
const getOnly=(url,options)=>{if(options?.method!=='GET'||options.body!==undefined)throw Error('GET_ONLY');return fetch(url,options);};
export const mountedRouteReadRuntime=()=>getMountedRouteReadRuntime({enabled:PROJECTED_ROUTE_READ_ENABLED,storage:AsyncStorage,apiBase:API_BASE_URL,getToken:apiRouteExpectedToken,peekToken:apiRouteCurrentToken,getTokenGeneration:apiRouteTokenGeneration,fetchRead:getOnly,clock:activityClock});
