/**
 * @fileoverview Utility script to poll the sandbox proxy's project endpoint and extract information
 * about the project token, such as the embedded timestamp and whether or not it actually works.
 */

const ID = process.env.PROBE_PROJECT_ID || '10128407';
const LOCALHOST_API = process.env.PROBE_API_ORIGIN || 'http://localhost:8080';
const PROJECTS_API = process.env.PROBE_PROJECTS_ORIGIN || 'https://projects.scratch.mit.edu';

const readProjectToken = (json: unknown): string => {
  if (typeof json === 'object' && json !== null && 'project_token' in json) {
    const token = (json as {project_token: unknown}).project_token;
    if (typeof token === 'string') return token;
  }
  throw new Error('Response did not contain a project_token');
};

const run = async (url: string): Promise<never> => {
  console.log(`Using ${url} with ID ${ID}`);

  while (true) {
    const apiResponse = await fetch(url.replace('$id', ID));
    if (!apiResponse.ok) {
      throw new Error(`Could not get metadata: ${apiResponse.status}`);
    }
    const token = readProjectToken(await apiResponse.json());
    const tokenTimestamp = +(token.split('_')[0] ?? 0);
    const currentTime = Math.round(Date.now() / 1000);
    const delta = (tokenTimestamp - currentTime).toString().padStart(3, ' ');
    process.stdout.write(`${tokenTimestamp} - ${currentTime} = ${delta}${delta.startsWith('-') ? ' !!! expired !!!' : ''} ... `);

    const projectResponse = await fetch(`${PROJECTS_API}/${ID}?token=${token}`);
    if (projectResponse.ok) {
      process.stdout.write('OK\n');
    } else {
      process.stdout.write(`ERROR: ${projectResponse.status}\n`);
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
};

run(`${LOCALHOST_API}/proxy/projects/$id`)
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
