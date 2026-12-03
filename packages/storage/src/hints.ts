/**
 * Plain-language hints shown to a non-technical organiser. The wording follows the
 * error-to-hint table in the research report. `{name}` placeholders are filled by `renderHint`.
 */

export const HINTS = {
  // Endpoint validation
  endpoint_invalid: "That doesn't look like a web address. It should start with https://",
  endpoint_not_https: 'The Endpoint must start with https:// (plain http is not allowed).',
  endpoint_has_credentials: 'Remove the user name or password from the Endpoint. Put keys only in the key boxes.',
  endpoint_port: 'That port is not allowed. Use the normal https address without a port number.',
  endpoint_ip_literal:
    'Use the provider’s web address (like s3.example.com), not a numeric IP address.',
  endpoint_private_host:
    'That address points to a private or local network, which we can’t reach. Use a public https address.',
  endpoint_own_host: 'That address belongs to this website, not to a storage provider.',
  endpoint_has_path: 'The Endpoint should look like https://… with nothing after the domain.',
  endpoint_has_bucket: 'Remove the bucket name from the Endpoint and put it only in the Bucket box.',
  endpoint_wrong_provider:
    'That address doesn’t belong to the provider you picked. Check the provider, or choose "Other S3-compatible".',
  endpoint_private_address:
    'That address resolves to a private or reserved network address, which is not allowed.',
  endpoint_dns_failed: "We couldn't find that address. Check the Endpoint for typos.",

  // Reachability and credentials
  unreachable: "We couldn't reach that address. Check the Endpoint for typos.",
  timeout: 'Your storage took too long to answer. Check the Endpoint, then try again.',
  redirect:
    'Your storage answered with a redirect. The Endpoint or Region is probably wrong for this bucket.',
  invalid_access_key:
    "This key ID isn't recognised here. Check you copied the key ID, not the key's name, and picked the right provider.",
  signature_mismatch:
    "The secret doesn't match the key ID. Paste it again with no spaces. For R2, the Region must be `auto`.",
  wrong_region: 'Your bucket is in a different region. Set Region to `{region}`.',
  no_such_bucket: "There's no bucket called `{bucket}` at this address. Check the spelling and region.",
  bucket_access_denied:
    'The key works but can’t see this bucket. Make sure the key is allowed to use this bucket.',
  read_only_key:
    'The key is read-only. Give it Read & Write permission (Object Read & Write / Read and Write / Read/Write/Delete).',
  cannot_delete:
    "The key can't delete files. Add delete permission, or old photos will pile up in your bucket.",
  access_denied: 'Your storage refused this request. Check the key’s permissions for this bucket.',
  acl_not_supported: 'This bucket does not accept per-file permissions. We switched that option off for you.',
  clock_skew: 'The clock on our server is off, so your storage rejected the request. Try again in a minute.',
  not_public:
    "Files upload but aren't public. Turn on public access, or keep private links (that works too).",
  public_url_wrong:
    'The Public link address looks wrong. It should be the address that ends in your bucket or custom domain.',
  cors_blocked:
    "Your bucket doesn't allow this website yet. Paste the CORS rule shown below into your bucket settings.",
  presign_expired: 'The upload link expired. We will make a new one and try again.',
  sas_expired: 'Your access link has expired. Generate a new SAS with a later expiry.',
  gcs_key_propagation: 'New Google keys take up to a minute to start working. Try again shortly.',
  wasabi_wrong_region:
    'Use the endpoint for your bucket’s region, e.g. `s3.eu-central-1.wasabisys.com`.',
  read_back_mismatch:
    'The file we uploaded came back different. Something between us and your storage is changing files.',
  quota_exceeded: 'Your storage account is full or over its limit. Free up space or upgrade your plan.',
  throttled: 'Your storage is asking us to slow down. Try again in a minute.',
  provider_unavailable: 'Your storage provider is having problems right now. Try again later.',
  unsupported: 'Your storage provider does not support something we need. Check the provider choice.',
  invalid_request: 'Your storage rejected the request as invalid. Check the settings for your provider.',
  invalid_key: 'That file name is not allowed.',
  not_found: 'That file does not exist.',

  // Upload validation
  upload_empty: 'The file is empty.',
  upload_too_large: 'The file is too big. The limit is {limit}.',
  upload_type_not_allowed: 'Only JPEG, PNG, WebP, GIF and AVIF images are allowed.',
  upload_type_mismatch: "The file's contents don't match its type. Export it again as a normal image.",
  upload_length_mismatch: 'The upload was cut off or longer than it said. Try again.',

  unknown: 'Something went wrong talking to your storage. Try again, and contact support if it keeps happening.',
} as const satisfies Record<string, string>;

export type HintKey = keyof typeof HINTS;

const FALLBACK_PARAMS: Record<string, string> = {
  region: "your bucket's region",
  bucket: 'that name',
  limit: 'the allowed size',
};

/** Fills `{name}` placeholders. Missing params fall back to a neutral phrase. */
export function renderHint(key: HintKey, params: Record<string, string | undefined> = {}): string {
  return HINTS[key].replace(/\{(\w+)\}/g, (_m, name: string) => params[name] ?? FALLBACK_PARAMS[name] ?? name);
}
