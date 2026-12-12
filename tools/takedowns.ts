import * as takedowns from '../src/takedowns.ts';
import * as ScratchUtils from '../src/lib/ScratchUtils.ts';

const usage = (): never => {
  console.error(`Usage:
  bun tools/takedowns.ts list
  bun tools/takedowns.ts add [url] <project id> [project id...]
  bun tools/takedowns.ts remove <project id> [project id...]

Database: ${takedowns.dbPath}`);
  process.exit(1);
};

const validateProjectIds = (projectIds: string[]): void => {
  if (projectIds.length === 0) usage();
  for (const projectId of projectIds) {
    if (!ScratchUtils.isValidIdentifier(projectId)) {
      console.error(`Invalid project ID: ${projectId}`);
      process.exit(1);
    }
  }
};

const [command, ...args] = process.argv.slice(2);

if (command === 'list') {
  for (const {project_id, url, added_at} of takedowns.list()) {
    console.log(`${project_id}\t${new Date(added_at).toISOString()}\t${url || '(no url)'}`);
  }
} else if (command === 'add') {
  // The URL is optional. A project ID is never a valid URL, so there is no ambiguity.
  const first = args[0];
  let url: string | null = null;
  let projectIds = args;
  if (first !== undefined && !ScratchUtils.isValidIdentifier(first)) {
    url = first;
    projectIds = args.slice(1);
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      console.error(`Invalid URL: ${url}`);
      process.exit(1);
    }
    if (parsedUrl.protocol !== 'https:') {
      console.error(`Invalid URL: ${url}`);
      process.exit(1);
    }
  }
  validateProjectIds(projectIds);
  for (const projectId of projectIds) {
    const existing = takedowns.get(projectId);
    // Adding without a URL never clears an existing one
    if (existing && (url === null || existing.url === url)) {
      console.log(`${projectId} was already taken down`);
      continue;
    }
    takedowns.add(projectId, url);
    console.log(existing ? `Updated ${projectId} (was ${existing.url || 'no url'})` : `Added ${projectId}`);
  }
} else if (command === 'remove') {
  validateProjectIds(args);
  for (const projectId of args) {
    console.log(takedowns.remove(projectId) ? `Removed ${projectId}` : `${projectId} was not taken down`);
  }
} else {
  usage();
}
