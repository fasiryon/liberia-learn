// Owner-operated launcher for ONE paid factory run (CoS 12-13). It adds no authority: every gate lives in
// runLiveCli (ambient routing, clean checkout, containment, academic + ATLAS_PASS acceptance, plan eligibility,
// owner allocation + execution pin, pilot claim, keys, spend ledger). On failure it prints only the refusal code,
// never a stack or request data. modelProofCli keeps refusing --live; this is the only live entry point.
const path = require('node:path');
const { createJiti } = require('jiti');
const load = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') }, fsCache: false });
load.import('./liveRunCli.ts')
  .then(module => module.runLiveCli(process.argv.slice(2)))
  .then(summary => console.log(JSON.stringify(summary)))
  .catch(error => { console.error(String((error && error.message) || 'factory_live_failed').split('\n')[0]); process.exitCode = 1; });
