/** A/B rotation browser suite entry point (CoS 2026-11-09). Same credential contract as run-school-day.ts:
 * generated per run, passed only through the environment, redacted from all child output; no credential files. */
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {AB_EMAILS} from './ab-day-contract';
import {requireSyntheticSchoolDayDatabase} from './school-day-contract';
import {redactSyntheticSecrets} from './secret-output';
requireSyntheticSchoolDayDatabase(process.env);
const passwords=Object.fromEntries(Object.keys(AB_EMAILS).map(key=>[key,randomBytes(24).toString('base64url')]));
const redact=(text:string)=>redactSyntheticSecrets(text,Object.values(passwords));
const env={...process.env,DEBUG:'',PWDEBUG:'',SYNTHETIC_PREVIEW_SEED:'0',AB_SYNTHETIC_PASSWORDS:JSON.stringify(passwords)};
function run(argv:string[]){
  const result=spawnSync(process.execPath,['--max-old-space-size=512',...argv],{env,encoding:'utf8',maxBuffer:20*1024*1024});
  if(result.stdout)process.stdout.write(redact(result.stdout));
  if(result.stderr)process.stderr.write(redact(result.stderr));
  if(result.error||result.status!==0)process.exit(result.status||1);
}
// Seed twice: repeating the fixture must preserve IDs and row counts (the spec checks them).
run(['--import','tsx','scripts/e2e/seed-ab-day.ts']);
run(['--import','tsx','scripts/e2e/seed-ab-day.ts']);
run(['node_modules/@playwright/test/cli.js','test','e2e/ab-school-day.spec.ts','--project=chromium']);
