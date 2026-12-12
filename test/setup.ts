import fs from 'node:fs';
import path from 'node:path';

// Modules read CACHE_DIRECTORY / LOGS_DIRECTORY / NODE_ENV at import time, so this
// setup file must run before the test files import any application module.
const dataDirectory = path.join(import.meta.dirname, '..', '.test-data');
fs.mkdirSync(dataDirectory, {recursive: true});
fs.mkdirSync(path.join(dataDirectory, 'logs'), {recursive: true});

process.env.NODE_ENV = 'test';
process.env.CACHE_DIRECTORY = dataDirectory;
process.env.LOGS_DIRECTORY = path.join(dataDirectory, 'logs');
delete process.env.METRICS_PORT;
