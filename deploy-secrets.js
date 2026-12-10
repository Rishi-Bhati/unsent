const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const envPath = path.join(__dirname, '.env');
if (!fs.existsSync(envPath)) {
  console.error("Error: .env file not found! Please copy .env.example or create a .env file.");
  process.exit(1);
}

const content = fs.readFileSync(envPath, 'utf-8');
const lines = content.split(/\r?\n/);
const envVars = {};

for (const rawLine of lines) {
  const trimmedStart = rawLine.trimStart();
  if (!trimmedStart || trimmedStart.startsWith('#')) continue;
  const eqIdx = trimmedStart.indexOf('=');
  if (eqIdx === -1) continue;
  const key = trimmedStart.substring(0, eqIdx).trim();
  let val = trimmedStart.substring(eqIdx + 1).replace(/\r$/, '');
  if (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1);
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(key)) {
    console.error(`Ignoring invalid environment variable name: ${key}`);
    continue;
  }
  envVars[key] = val;
}

// 1. Write to .dev.vars for local development
console.log("Writing secrets to .dev.vars for local development...");
let devVarsContent = "";
for (const [key, val] of Object.entries(envVars)) {
  devVarsContent += `${key}=${val}\n`;
}
const devVarsPath = path.join(__dirname, '.dev.vars');
fs.writeFileSync(devVarsPath, devVarsContent, { encoding: 'utf-8', mode: 0o600 });
try { fs.chmodSync(devVarsPath, 0o600); } catch (_) {}
console.log(".dev.vars written successfully.");

const localWrangler = path.join(__dirname, 'node_modules', '.bin', 'wrangler');
const hasLocalWrangler = fs.existsSync(localWrangler);
const wranglerCmd = hasLocalWrangler ? localWrangler : 'npx';
const wranglerArgsPrefix = hasLocalWrangler ? [] : ['wrangler'];

// 2. Upload to Cloudflare if --prod flag is present
const args = process.argv.slice(2);
if (args.includes('--prod')) {
  console.log("\nUploading secrets to Cloudflare production...");
  const failedKeys = [];
  for (const [key, val] of Object.entries(envVars)) {
    try {
      console.log(`Uploading secret: ${key}...`);
      execFileSync(wranglerCmd, [...wranglerArgsPrefix, 'secret', 'put', key], {
        input: val,
        stdio: ['pipe', 'inherit', 'inherit']
      });
    } catch (err) {
      failedKeys.push(key);
      console.error(`Failed to upload ${key}. Make sure you are logged into wrangler and have created the database/worker.`);
    }
  }
  if (failedKeys.length > 0) {
    console.error(`\nFailed to upload secret(s): ${failedKeys.join(', ')}`);
    process.exit(1);
  }
  console.log("Production secrets deployment complete.");
} else {
  console.log("\nLocal environment set up.");
  console.log("To deploy these secrets to Cloudflare Production, run: npm run secrets:deploy -- --prod");
}
