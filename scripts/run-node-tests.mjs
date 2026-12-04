import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const testsRoot = 'tests';
const testFiles = [];

function collectTestFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectTestFiles(filePath);
    } else if (entry.isFile() && /\.test\.(?:js|mjs)$/.test(entry.name)) {
      testFiles.push(relative(process.cwd(), filePath));
    }
  }
}

collectTestFiles(testsRoot);
testFiles.sort();

if (testFiles.length === 0) {
  throw new Error(`Aucun fichier de test Node trouvé sous ${testsRoot}/`);
}

const result = spawnSync(process.execPath, ['--test', '--test-force-exit', ...testFiles], {
  env: { ...process.env, NODE_ENV: 'test' },
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
