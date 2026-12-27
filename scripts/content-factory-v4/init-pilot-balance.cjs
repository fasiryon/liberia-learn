// Owner-operated, ONE-TIME initialization of the canonical $50 pilot balance (CoS 12-13). It takes no arguments and
// writes only <main checkout>/artifacts/factory-live/pilot-balance.json, refusing if that file already exists (wx).
const path = require('node:path');
const { createJiti } = require('jiti');
const load = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') }, fsCache: false });
if (process.argv.length > 2) { console.error('factory_pilot_init_takes_no_arguments'); process.exitCode = 1; }
else load.import('../../lib/content-factory/v2/pilotBalance.ts')
  .then(module => { const file = module.canonicalPilotBalancePath(); module.initializePilotBalance(file); console.log(JSON.stringify({ initialized: file, capUsd: module.PILOT_CAP_USD })); })
  .catch(error => { console.error(String((error && error.message) || 'factory_pilot_init_failed').split('\n')[0]); process.exitCode = 1; });
