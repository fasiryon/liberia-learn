const path = require('node:path');
const { createJiti } = require('jiti');
const load = createJiti(__filename, { alias: { '@': path.resolve(__dirname, '../..') }, fsCache: false });
const args = process.argv.slice(2);
if (args.includes('--record')) {
  load.import('./modelProofHarness.ts').then(module => module.replayHarnessFixture(args))
    .then(result => console.log(JSON.stringify(result)))
    .catch(() => { console.error('factory_harness_replay_failed'); process.exitCode = 1; });
} else if (args.length !== 2 || args[0] !== '--input') {
  console.error('Usage: replay-model-proof.cjs --input <sealed-directory>');
  process.exitCode = 1;
} else load.import('./modelProofCli.ts').then(module => module.replayProofDirectory(args[1]))
  .then(result => console.log(JSON.stringify(result)))
  .catch(() => { console.error('factory_replay_failed'); process.exitCode = 1; });
