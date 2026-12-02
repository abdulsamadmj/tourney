import { createDriver } from '../src/index.js';
import { describeDriverContract } from './contract.js';

describeDriverContract('memory', () => ({ driver: createDriver({ kind: 'memory' }) }));

describeDriverContract('memory with key prefix and public URL', () => ({
  driver: createDriver({ kind: 'memory', keyPrefix: 'tenant-a/', publicBaseUrl: 'https://media.example.com' }),
}));
