import { StorageError } from './errors.js';
import { AzureBlobDriver } from './drivers/azure.js';
import { MemoryDriver } from './drivers/memory.js';
import { R2BindingDriver } from './drivers/r2-binding.js';
import { S3Driver } from './drivers/s3.js';
import type { DriverDeps, StorageConfig, StorageDriver } from './types.js';

/**
 * Builds a driver from a config. Pure: no I/O happens until a method is called.
 * Inject `fetch` and `now` for deterministic tests.
 */
export function createDriver(config: StorageConfig, deps: DriverDeps = {}): StorageDriver {
  switch (config.kind) {
    case 's3':
      return new S3Driver(config, deps);
    case 'r2-binding':
      return new R2BindingDriver(config, deps);
    case 'azure':
      return new AzureBlobDriver(config, deps);
    case 'memory':
      return new MemoryDriver(config);
    default:
      throw new StorageError({ code: 'misconfig', hint: 'unsupported', op: 'config' });
  }
}
