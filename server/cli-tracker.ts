import { getTrackerStatus, installTracker } from './tracker';

const cmd = process.argv[2] || 'status';
const envFlagIdx = process.argv.indexOf('--env');
const envId = envFlagIdx >= 0 ? process.argv[envFlagIdx + 1] || 'local' : 'local';

async function main() {
  if (cmd === 'install') {
    console.log(`Installing jd_inspector tracker triggers on "${envId}"...`);
    const res = await installTracker(envId);
    console.log(`Done! Attached triggers to ${res.attachedCount} tables.`);
    console.log(JSON.stringify(res.status, null, 2));
    return;
  }
  const st = await getTrackerStatus(envId);
  console.log(JSON.stringify(st, null, 2));
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
