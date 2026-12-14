// Telling "the connection is lost" from "the program has a bug". Pure function, no DOM.
//
// A screen is loaded when it is needed. With no connection (a tunnel, a weak signal) that load fails with a
// message that depends on the browser; the person must then read "check your connection, try again", not
// "something went wrong on this page".

const LOAD_FAILURE = /dynamically imported module|importing a module script|failed to fetch|load failed|networkerror|network error|error loading dynamically/i;

/**
 * online: the value of navigator.onLine (false means the browser knows it is offline).
 * Returns true when the error is a loading problem, which a new try can solve.
 */
export function isLoadProblem(error, online = true) {
  if (online === false) return true;
  return LOAD_FAILURE.test(`${error?.name ?? ''} ${error?.message ?? ''}`);
}
