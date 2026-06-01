const fs = require('fs');
const path = require('path');

const appDir = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();
const srcDir = path.join(appDir, 'src');
const distDir = path.join(appDir, 'dist');

function latestMtimeMs(dir) {
  if (!fs.existsSync(dir)) {
    return 0;
  }
  let latest = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === 'dist') {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      latest = Math.max(latest, latestMtimeMs(fullPath));
      continue;
    }
    latest = Math.max(latest, stat.mtimeMs);
  }
  return latest;
}

if (!fs.existsSync(distDir)) {
  console.error(`[start] Missing dist directory for ${path.relative(process.cwd(), appDir) || appDir}. Run build before start.`);
  process.exit(1);
}

const latestSrc = latestMtimeMs(srcDir);
const latestDist = latestMtimeMs(distDir);

if (latestSrc > latestDist + 1000) {
  console.error(`[start] Refusing to start stale dist for ${path.relative(process.cwd(), appDir) || appDir}. Source is newer than dist. Run build before start.`);
  process.exit(1);
}
