// After a `git pull`, node_modules can be behind package-lock.json, and the build then fails
// with "failed to resolve import". This runs before the iOS build and installs what's missing.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** The packages the lock file names that aren't installed, or are at another version. */
function behind() {
  const { packages } = readJson(join(root, 'package-lock.json'));
  return Object.entries(packages)
    .filter(([path, wanted]) => {
      if (!path.includes('node_modules/') || wanted.link) return false;
      const installed = readJson(join(root, path, 'package.json'));
      // Optional packages are often for another kind of computer, so they may well be missing.
      if (!installed) return !wanted.optional && !wanted.devOptional;
      return installed.version !== wanted.version;
    })
    .map(([path]) => path.split('node_modules/').pop());
}

const missing = behind();
if (missing.length) {
  const names = missing.slice(0, 5).join(', ') + (missing.length > 5 ? '…' : '');
  console.log(`Installing packages that changed since the last install (${names})`);
  // `npm run -w` hands its workspace choice down; the install has to cover the whole project.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_config_workspaces?$/i.test(k)));
  // --no-save leaves package-lock.json as it is, so the next `git pull` isn't blocked.
  const { status } = spawnSync('npm', ['install', '--no-save'], { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' });
  if (status !== 0 || behind().length) {
    console.error('\nThe packages could not be installed. Run "npm install" in the project folder, then try again.');
    process.exit(1);
  }
}
