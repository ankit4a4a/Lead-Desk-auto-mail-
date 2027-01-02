const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const roots = ['server.js', 'src', 'tests', 'scripts', 'public'];
const files = [];
function walk(target) {
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (target.endsWith('.js')) files.push(target);
    return;
  }
  for (const entry of fs.readdirSync(target)) walk(path.join(target, entry));
}
for (const root of roots) if (fs.existsSync(root)) walk(root);
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed++;
    process.stderr.write(`\n[syntax error] ${file}\n${result.stderr || result.stdout}`);
  }
}
if (failed) {
  process.stderr.write(`\n${failed}/${files.length} JavaScript files failed syntax check.\n`);
  process.exit(1);
}
console.log(`Syntax OK: ${files.length} JavaScript files checked.`);
