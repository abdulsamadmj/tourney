/**
 * @tourney/storage: provider-agnostic object storage for Tourney tenants.
 * No imports from the app, D1 or a Worker env. See README.md for the integration contract.
 */
export type * from './types.js';
export { createDriver } from './create.js';
export { S3Driver, createS3Driver } from './drivers/s3.js';
export { R2BindingDriver } from './drivers/r2-binding.js';
export { MemoryDriver, createMemoryDriver } from './drivers/memory.js';
export { AzureBlobDriver, AZURE_API_VERSION, parseSasToken } from './drivers/azure.js';

export {
  StorageError,
  STORAGE_ERROR_CODES,
  classifyError,
  errorFrom,
  isStorageError,
  type Classification,
  type ClassifyInput,
  type StorageErrorCode,
  type StorageErrorInit,
  type VerifyStepId,
} from './errors.js';
export { HINTS, renderHint, type HintKey } from './hints.js';

export {
  validateEndpoint,
  validateEndpointWithDns,
  checkResolvedAddresses,
  type EndpointPolicy,
  type DnsCheckOptions,
} from './endpoint.js';
export { isPrivateOrReservedIp, looksLikeIpLiteral, parseIPv4, parseIPv6 } from './ip.js';

export {
  verifyConnection,
  VERIFY_STEPS,
  type VerifyOptions,
  type VerifyReport,
  type VerifyStepResult,
  type StepStatus,
} from './verify.js';

export {
  providerPreset,
  listProviderPresets,
  buildStorageConfig,
  renderPolicy,
  renderPublicPolicy,
  renderCorsSnippet,
  providerFacts,
  PROVIDER_PICKER_HINT,
  FIELD_HINTS,
  type ProviderPreset,
  type PresetField,
  type PresetFieldName,
  type PresetStep,
  type PresetBadge,
  type PresetInput,
  type BuildOptions,
  type CorsFormat,
  type SupportTier,
} from './presets.js';
export { PROVIDER_FACTS, type ProviderFacts } from './provider-facts.js';

export {
  sniffImageType,
  validateUpload,
  validateUploadHead,
  makeObjectKey,
  safeImageHeaders,
  IMAGE_EXTENSIONS,
  DEFAULT_ALLOWED_TYPES,
  DEFAULT_MAX_UPLOAD_BYTES,
  SNIFF_BYTES,
  type ImageType,
  type UploadPolicy,
  type ValidUpload,
} from './upload.js';

export {
  planMigration,
  copyBatch,
  DEFAULT_MIGRATION_BATCH,
  type MigrationItem,
  type MigrationPlan,
  type CopyBatchOptions,
  type CopyBatchResult,
  type CopyResult,
  type CopyStatus,
} from './migrate.js';

export { bucketedSignTime, MAX_PRESIGN_SECONDS } from './util.js';
export { exactLength, teeExact, peekStream, bufferExact, hasNativeFixedLength, lengthMismatchError, type ExactStream, type PeekedStream } from './stream.js';
export { redactUrl, scrubText, maskSecret } from './secrets.js';
