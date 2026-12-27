const path = require('node:path');
const { createJiti } = require('jiti');
const load = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') }, fsCache: false });
const args = process.argv.slice(2);
const harness = args.includes('--mode') || args.includes('--record');
load.import(harness ? './modelProofHarness.ts' : './modelProofCli.ts').then(module => harness ? module.runHarnessFixture(args) : module.runProofCli(args))
  .then(result => console.log(JSON.stringify(result)))
  .catch(() => { console.error('factory_fixture_proof_failed; no live execution is authorized'); process.exitCode = 1; });
