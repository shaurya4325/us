// Ship an update to both phones: builds the next build number, signs the APK and publishes it as the latest GitHub
// Release. Every installed us!! (build 7+) sees it within minutes and offers "Update now"; closed apps get a
// notification from the background poller.
//   node tools/release.mjs "What's new, one line per change"        (add --dry to build without publishing)
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const notes = process.argv.slice(2).filter((a) => !a.startsWith('--')).join('\n').trim();
const dry = process.argv.includes('--dry');
if (!notes) { console.error('usage: node tools/release.mjs "what\'s new" [--dry]'); process.exit(1); }
const sh = (cmd, env = {}) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, ...env }, cwd: new URL('..', import.meta.url) });
const out = (cmd) => execSync(cmd, { cwd: new URL('..', import.meta.url) }).toString().trim();

// guard: never ship the solo test copy
const strings = fs.readFileSync(new URL('../android/app/src/main/res/values/strings.xml', import.meta.url), 'utf8');
if (!strings.includes('<string name="app_name">us!!</string>')) throw new Error('strings.xml still names the test app; run git checkout on it first');

const tags = JSON.parse(out('gh release list --limit 100 --json tagName')).map((r) => Number(String(r.tagName).replace(/\D/g, '')) || 0);
const build = Math.max(0, ...tags) + 1;
console.log(`\n→ building us!! build ${build}\n`);
sh('npm run build', { VITE_BUILD: String(build), VITE_SOLO: '' });
sh('npx cap sync android');
const JAVA_HOME = process.env.JAVA_HOME_US || 'C:/Program Files/Unity/Hub/Editor/6000.0.85f1/Editor/Data/PlaybackEngines/AndroidPlayer/OpenJDK';
execSync(process.platform === 'win32' ? '.\\gradlew.bat assembleRelease -q' : './gradlew assembleRelease -q', { stdio: 'inherit', cwd: new URL('../android', import.meta.url), env: { ...process.env, US_BUILD: String(build), US_APP_ID: '', JAVA_HOME } });
fs.mkdirSync(new URL('../release', import.meta.url), { recursive: true });
fs.copyFileSync(new URL('../android/app/build/outputs/apk/release/app-release.apk', import.meta.url), new URL('../release/us-app.apk', import.meta.url));
// Windows: installer + portable copy of the same build
if (!process.argv.includes('--no-pc')) execSync('npm run dist', { stdio: 'inherit', cwd: new URL('../desktop', import.meta.url), env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' } });
const mb = (fs.statSync(new URL('../release/us-app.apk', import.meta.url)).size / 1048576).toFixed(1);
console.log(`\n✓ release/us-app.apk · build ${build} · ${mb} MB`);
if (dry) { console.log('(dry run: not published)'); process.exit(0); }
fs.writeFileSync(new URL('../release/notes.md', import.meta.url), notes + '\n');
sh(`gh release create v${build} release/us-app.apk release/pc/us-pc-setup.exe release/pc/us-pc-portable.exe --title "us!! build ${build}" --notes-file release/notes.md`);
console.log(`\n✓ published v${build}: both phones will offer the update within minutes`);
