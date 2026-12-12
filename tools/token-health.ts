import Database from 'better-sqlite3';
import {SCRATCH_PROJECTS} from '../src/service-endpoints.ts';

const dbFile = process.argv[2];
if (!dbFile) {
  console.error('Usage: bun tools/token-health.ts <path to cache sqlite database>');
  process.exit(1);
}

interface CacheRow {
  id: string;
  status: number;
  data: Buffer;
}

interface TokenEntry {
  project: string;
  token: string;
}

const db = new Database(dbFile);
db.pragma('journal_mode = WAL');

const readToken = (row: CacheRow): string | null => {
  const json: unknown = JSON.parse(row.data.toString());
  if (typeof json === 'object' && json !== null && 'project_token' in json) {
    const token = (json as {project_token: unknown}).project_token;
    return typeof token === 'string' ? token : null;
  }
  return null;
};

const entries: TokenEntry[] = [];
const rows = db.prepare<[], CacheRow>(`SELECT id, status, data FROM cache WHERE id LIKE 'projects/%' ORDER BY id;`).all();
for (const row of rows) {
  if (row.status !== 200) continue;
  const token = readToken(row);
  const project = row.id.split('/')[1];
  if (!token || !project) continue;
  entries.push({project, token});
}

db.close();

const probes = entries.map(async ({project, token}) => {
  const controller = new AbortController();
  const result = await fetch(`${SCRATCH_PROJECTS}/${project}?token=${token}`, {
    signal: controller.signal,
    headers: {
      'user-agent': 'github.com/Sailfish-Studio/sailfish-sandbox tools/token-health.ts'
    }
  });
  controller.abort();
  return {
    project,
    token,
    status: result.status
  };
});

Promise.all(probes).then((results) => {
  const currentTime = Math.round(Date.now() / 1000);

  const header = ['id', 'status', 'expires', 'expected', 'actual'];
  const rows: string[][] = [header];
  for (const {project, token, status} of results) {
    rows.push([
      project,
      String(status),
      token.split('_')[0] ?? '',
      String(+(token.split('_')[0] ?? 0) > currentTime),
      String(status === 200)
    ]);
  }

  const widths: number[] = [];
  const headerRow = rows[0]!;
  for (let i = 0; i < headerRow.length; i++) {
    widths.push(rows.reduce((max, row) => Math.max(max, (row[i] ?? '').length), 0));
  }

  let out = '';
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      out += `${(row[i] ?? '').padEnd(widths[i] ?? 0)} `;
    }
    out += '\n';
  }

  console.log('-'.repeat(80));
  console.log(out.trim());
  console.log('-'.repeat(80));

  const okay = results.filter((result) => result.status === 200).length;
  const failed = results.length - okay;
  console.log(`Current timestamp: ${currentTime}`);
  console.log(`OK: ${okay}   Invalid: ${failed}`);

  process.exit(0);
});
