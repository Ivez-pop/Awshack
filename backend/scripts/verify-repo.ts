// Repository-level checks that are not covered by typecheck/tests. Run from backend/: npm run verify.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ConfigSchema } from '../src/config';
import { modules } from '../src/modules';

const root = join(import.meta.dirname, '../..');
const failures: string[] = [];
const check = (ok: boolean, msg: string) => { if (!ok) failures.push(msg); };
const read = (p: string) => readFileSync(join(root, p), 'utf8');

// 1. All 11 modules registered and documented.
check(modules.map((m) => m.number).join() === [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].join(), 'modules must be numbered 1..11 in order');
const modulesDoc = read('docs/modules/MODULES.md');
for (const m of modules) check(modulesDoc.includes(`Module ${String(m.number).padStart(2, '0')}`), `docs/modules/MODULES.md missing Module ${m.number}`);

// 2. Required documents.
for (const f of [
  'README.md', 'backend/README.md', 'docs/architecture/ARCHITECTURE.md', 'docs/modules/MODULES.md', 'docs/database/DATABASE_DESIGN.md',
  'docs/api/API_SPECIFICATION.md', 'docs/architecture/AWS_ARCHITECTURE.md', 'docs/security/SECURITY.md',
  'docs/development/DEVELOPMENT_GUIDE.md', 'docs/development/IMPLEMENTATION_ROADMAP.md', 'docs/development/ENVIRONMENT_SETUP.md',
]) check(existsSync(join(root, f)), `missing ${f}`);

// 3. Priority labels are forbidden in docs (all modules are equal).
const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((n) => {
  const rel = join(dir, n);
  if (['node_modules', 'dist', 'dist-lambda', '.git'].includes(n)) return [];
  return statSync(join(root, rel)).isDirectory() ? files(rel) : [rel];
});
const all = files('.').filter((f) => !/package-lock\.json$|\.(png|jpg|ico)$/.test(f));
for (const f of all.filter((x) => x.endsWith('.md'))) {
  check(!/\bP[0-3]\b|\bMVP\b/.test(read(f)), `${f}: contains a priority label (P0-P3/MVP)`);
}
// 4. The previous project's name must not appear anywhere.
for (const f of all) if (f !== 'backend/scripts/verify-repo.ts') check(!/e[\s-]?labs[\s-]?eventhub/i.test(read(f)), `${f}: contains a forbidden legacy project name`);

// 5. No committed credentials.
const SECRET = [/AKIA[0-9A-Z]{16}/, /-----BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY-----/, /aws_secret_access_key\s*[=:]\s*\S{20,}/i, /postgres(ql)?:\/\/[^:@\s]+:[^@\s]+@/];
for (const f of all.filter((x) => !x.startsWith('docs/api/openapi/') && x !== 'backend/scripts/verify-repo.ts')) {
  const text = read(f);
  for (const re of SECRET) check(!re.test(text), `${f}: looks like a committed credential (${re})`);
}
check(!existsSync(join(root, 'backend/.env')) || execFileSync('git', ['check-ignore', 'backend/.env'], { cwd: root }).length > 0, 'backend/.env must be git-ignored');

// 6. backend/.env.example lists every config key.
const exampleKeys = new Set(read('backend/.env.example').split('\n').map((l) => /^([A-Z0-9_]+)=/.exec(l)?.[1]).filter(Boolean) as string[]);
for (const k of Object.keys(ConfigSchema.shape ?? {})) check(exampleKeys.has(k), `.env.example missing ${k}`);

if (failures.length) {
  console.error(failures.map((f) => `FAIL ${f}`).join('\n'));
  process.exit(1);
}
console.log(`repo checks passed (${modules.length} modules, ${all.length} files scanned)`);
