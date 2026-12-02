/**
 * The one place the Worker imports @tourney/storage (packages/storage, source TypeScript bundled by
 * wrangler; its only dependency, aws4fetch@1.0.20, is in the root package.json).
 */
export * from '../../packages/storage/src/index';
export {
  keyringFromEnv,
  createKeyring,
  sealCredential,
  openCredential,
  serializeSealed,
  parseSealed,
  resealIfStale,
  SecretError,
  type Keyring,
} from '../../packages/storage/src/secrets';
