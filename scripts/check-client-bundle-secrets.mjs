import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const distRoot = resolve(process.cwd(), 'dist');

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(fullPath));
    else if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

function isSensitiveEnvironmentName(name) {
  // Never exempt all VITE_ variables: an accidentally prefixed server secret
  // would be injected into the browser bundle by Vite.
  // Public Supabase URL/anon/publishable keys do not match this sensitive-name policy.
  return /(SECRET|TOKEN|API[_-]?KEY|SERVICE[_-]?ROLE|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|PASSWORD|ENCRYPTION[_-]?KEY|WEBHOOK[_-]?KEY|CLIENT[_-]?SECRET|APP[_-]?SECRET|SIGNING[_-]?SECRET|CONNECTION[_-]?STRING|DATABASE[_-]?URL|POSTGRES[_-]?URL|REDIS[_-]?URL|CREDENTIAL)/i.test(name);
}

const environmentSecrets = Object.entries(process.env)
  .filter(([name, value]) => isSensitiveEnvironmentName(name) && typeof value === 'string' && value.length >= 12)
  .map(([name, value]) => ({ name, value: value.trim() }))
  .filter((entry) => entry.value.length >= 12);

const credentialPatterns = [
  { name: 'OpenAI API credential pattern', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/g },
  { name: 'Resend API credential pattern', regex: /\bre_[A-Za-z0-9_]{20,}\b/g },
  { name: 'AWS access key identifier pattern', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Supabase secret key pattern', regex: /\bsb_secret_[A-Za-z0-9_-]{20,}\b/g },
  { name: 'GitHub token pattern', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/g },
  { name: 'Stripe or Paystack secret key pattern', regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'Slack token pattern', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Private key block pattern', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

let files;
try {
  files = await listFiles(distRoot);
} catch {
  console.error('[client-secret-scan] Production dist folder is missing. Run the Vite build first.');
  process.exit(1);
}

const findings = [];
for (const file of files) {
  const content = await readFile(file, 'utf8');
  const fileName = relative(process.cwd(), file);

  for (const entry of environmentSecrets) {
    if (content.includes(entry.value)) findings.push({ file: fileName, kind: 'server environment variable', name: entry.name });
  }

  for (const pattern of credentialPatterns) {
    pattern.regex.lastIndex = 0;
    if (pattern.regex.test(content)) findings.push({ file: fileName, kind: 'credential-like value', name: pattern.name });
  }
}

if (findings.length) {
  console.error('[client-secret-scan] Potential server credential exposure detected in the browser build:');
  for (const finding of findings) {
    console.error(` - ${finding.file}: ${finding.kind} (${finding.name})`);
  }
  console.error('[client-secret-scan] Remove the value from browser code and keep it in server-only configuration.');
  process.exit(1);
}

console.log(`[client-secret-scan] Passed. Checked ${files.length} production files; no server credentials detected.`);
