// The only origins a synthetic (E2E_SYNTHETIC=1) browser run may use: the disposable local server on port 3100, named
// by IP (school-day suites) or as localhost (the H demo run, CoS 12-22 option A: Next rewrites a loopback IP in
// middleware redirects to "localhost"). The server always binds 127.0.0.1. Anything else is refused.
const SYNTHETIC_ORIGINS = Object.freeze(['http://127.0.0.1:3100', 'http://localhost:3100']);
function syntheticOrigin(value) {
  const origin = value ?? 'http://127.0.0.1:3100';
  if (!SYNTHETIC_ORIGINS.includes(origin)) throw Error('school_day_browser_requires_local_disposable_server');
  return origin;
}
module.exports = { SYNTHETIC_ORIGINS, syntheticOrigin };
