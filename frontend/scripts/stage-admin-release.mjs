import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const frontend = fileURLToPath(new URL('../', import.meta.url));
const releaseDirectory = fileURLToPath(new URL('../dist/admin/releases/', import.meta.url));
const releaseOrigin = 'https://alisterbank.online';
const web = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).trim();
const [option, apkPath] = process.argv.slice(2);
if (!['--apk', '--web-only'].includes(option) || (option === '--apk' && !apkPath)) {
  throw new Error('Run with --apk <signed APK> or --web-only to retain the published APK.');
}

let android;
let apk;
if (option === '--apk') {
  const gradle = readFileSync(new URL('../../android-admin/build.gradle', import.meta.url), 'utf8');
  const [, build] = gradle.match(/^\s*versionCode (\d+)\s*$/m);
  const [, version] = gradle.match(/^\s*versionName '([^']+)'\s*$/m);
  apk = readFileSync(apkPath);
  android = {
    build: Number(build), version, path: `/admin/releases/Alister-Admin-${build}.apk`,
    sha256: createHash('sha256').update(apk).digest('hex'),
  };
} else {
  const response = await fetch(releaseOrigin + '/admin/releases/latest.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('The existing release manifest is unavailable.');
  ({ android } = await response.json());
  if (!Number.isSafeInteger(android?.build) || android.path !== `/admin/releases/Alister-Admin-${android.build}.apk`) {
    throw new Error('Invalid Android release manifest.');
  }
  const download = await fetch(releaseOrigin + android.path, { redirect: 'error' });
  if (!download.ok) throw new Error('The existing APK is unavailable.');
  apk = Buffer.from(await download.arrayBuffer());
}

if (apk.length > 25 * 1024 * 1024 || apk.toString('hex', 0, 4) !== '504b0304' ||
    createHash('sha256').update(apk).digest('hex') !== android.sha256) {
  throw new Error('The APK is invalid or exceeds the hosting limit.');
}

execFileSync('npm', ['run', 'build:verify'], {
  cwd: frontend, env: { ...process.env, VITE_ADMIN_WEB_BUILD: web }, stdio: 'inherit',
});
mkdirSync(releaseDirectory, { recursive: true });
writeFileSync(releaseDirectory + android.path.split('/').at(-1), apk);
// Existing phone shells use temporary web storage. Announce a new public panel
// build for a limited time, with dismissal for the current session.
const announceUntil = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
writeFileSync(releaseDirectory + 'latest.json', JSON.stringify({ web, android, announceUntil }, null, 2) + '\n');
