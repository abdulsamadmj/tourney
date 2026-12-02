/**
 * Provider presets: plain, JSON-serialisable data the "Connect your own storage" wizard renders
 * (fields, hints, numbered steps, policy and CORS snippets, badges, tier), plus pure helpers that
 * turn the organiser's answers into a validated `StorageConfig`.
 *
 * Text comes from the research report. Steps the report marks † / [unverified] (labels not checked
 * against live 2026 dashboards) carry `unverified: true` and need a click-through before launch.
 */
import { validateEndpoint } from './endpoint.js';
import { StorageError } from './errors.js';
import { PROVIDER_FACTS, type SupportTier } from './provider-facts.js';
import type { Addressing, AzureConfig, ProviderId, Result, S3Config, S3Provider } from './types.js';
import { normalizePrefix } from './util.js';

export type { SupportTier };

export type PresetFieldName =
  | 'accountId'
  | 'jurisdiction'
  | 'endpoint'
  | 'region'
  | 'projectRef'
  | 'namespace'
  | 'bucket'
  | 'keyPrefix'
  | 'accessKeyId'
  | 'secretAccessKey'
  | 'publicBaseUrl'
  | 'addressing'
  | 'aclPublicRead'
  | 'accountName'
  | 'container'
  | 'sasToken';

export interface PresetField {
  name: PresetFieldName;
  label: string;
  type: 'text' | 'password' | 'url' | 'select' | 'toggle';
  placeholder?: string;
  /** Plain-language help shown under the field. */
  hint: string;
  required: boolean;
  /** Write-only: never shown again after saving. */
  secret?: boolean;
  /** Collapsed under "Advanced". */
  advanced?: boolean;
  options?: { value: string; label: string }[];
  /** Free-text field with suggestions (e.g. regions). */
  suggestions?: string[];
  default?: string | boolean;
  /** Client-side regex (source) for a soft format check. */
  pattern?: string;
}

export interface PresetStep {
  n: number;
  /** Markdown-light text: **bold** marks a button or menu label. */
  text: string;
  /** Labels/flow not verified against the live 2026 dashboard. */
  unverified?: boolean;
  /** Optional code block (commands, JSON) shown under the step. */
  code?: string;
}

export interface PresetBadge {
  tone: 'warning' | 'info';
  text: string;
}

export type CorsFormat = 's3-json' | 's3-xml' | 'gcs-json' | 'azure-xml' | 'none';

export interface ProviderPreset {
  id: ProviderId;
  name: string;
  kind: 's3' | 'azure';
  tier: SupportTier;
  summary: string;
  docsUrl: string;
  badges: PresetBadge[];
  /** Fields in display order. Derived values (endpoint for R2/Wasabi/GCS…) are not asked for. */
  fields: PresetField[];
  endpoint: {
    /** `{name}` placeholders are field names; `{jurisdictionDot}` is `.eu`/`.fedramp`/''. */
    template?: string;
    /** The organiser pastes the endpoint (B2, MinIO, Other). */
    fromField?: boolean;
    unverified?: boolean;
  };
  region: {
    fixed?: string;
    default?: string;
    /** Regex (source) with one capture group that extracts the region from the endpoint host. */
    fromEndpoint?: string;
    /** Region is the value of this field. */
    fromField?: PresetFieldName;
    unverified?: boolean;
  };
  addressing: Addressing;
  /** Default for the ACL toggle. Only Spaces turns it on. */
  aclPublicRead: boolean;
  publicUrl: { template?: string; unverified?: boolean; note: string };
  publicAccess: { ease: 'easy' | 'manual' | 'support_ticket' | 'restricted'; note: string };
  steps: PresetStep[];
  /** What the organiser pastes back into the form. */
  pasteBack: string[];
  /** Least-privilege policy to paste, with `<BUCKET>` and `<PREFIX>` placeholders. */
  policy?: { format: 'aws-iam-json'; template: string; note: string; unverified?: boolean };
  /** Optional public-read bucket policy (AWS). */
  publicPolicy?: { format: 'aws-iam-json'; template: string; note: string };
  cors: { format: CorsFormat; template?: string; note: string; unverified?: boolean };
  notes: string[];
  /** Claims in this preset that the report marks unverified. */
  unverified: string[];
}

// ------------------------------------------------------------------------------- shared text

export const PROVIDER_PICKER_HINT =
  'Where your photos will live. Not sure? Cloudflare R2 and Backblaze B2 are the cheapest for images.';

export const FIELD_HINTS = {
  endpoint:
    "The address from your provider's bucket page. It starts with https:// and should not include your bucket name.",
  region: "R2 uses `auto`; we've filled it in. For Backblaze it's the middle part of the endpoint, like `us-west-004`.",
  bucket: "Exactly as it appears in your provider's dashboard, all lowercase.",
  keyPrefix: 'Keep tournament files in a sub-folder, e.g. `tourney/`. Leave blank to use the whole bucket.',
  accessKeyId: 'The shorter of the two codes your provider gave you. This is not a secret.',
  secretAccessKey:
    'The longer code, shown only once when you created the key. We encrypt it and never show it again. To change it, paste a new one.',
  publicBaseUrl:
    "The web address where anyone can view your photos, e.g. your custom domain or `https://pub-xxxx.r2.dev`. Leave blank and we'll use private, expiring links.",
  advanced: "Only change these if your provider's guide tells you to.",
} as const;

const AWS_POLICY = `{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::<BUCKET>",
      "Condition": { "StringLike": { "s3:prefix": ["<PREFIX>*"] } } },
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::<BUCKET>/<PREFIX>*" }
  ]
}`;

const AWS_PUBLIC_POLICY = `{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "PublicReadTourneyPhotos", "Effect": "Allow", "Principal": "*",
      "Action": "s3:GetObject", "Resource": "arn:aws:s3:::<BUCKET>/<PREFIX>*" }
  ]
}`;

const CORS_S3_JSON = `[{ "AllowedOrigins": ["<APP_ORIGIN>"], "AllowedMethods": ["GET","HEAD","PUT"],
   "AllowedHeaders": ["Content-Type"], "ExposeHeaders": ["ETag"], "MaxAgeSeconds": 3600 }]`;

const CORS_S3_XML = `<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin><APP_ORIGIN></AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>Content-Type</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
    <MaxAgeSeconds>3600</MaxAgeSeconds>
  </CORSRule>
</CORSConfiguration>`;

const CORS_GCS_JSON = `[
  {
    "origin": ["<APP_ORIGIN>"],
    "method": ["GET", "PUT", "HEAD"],
    "responseHeader": ["Content-Type", "ETag"],
    "maxAgeSeconds": 3600
  }
]`;

const CORS_AZURE_XML = `<Cors>
  <CorsRule>
    <AllowedOrigins><APP_ORIGIN></AllowedOrigins>
    <AllowedMethods>GET,PUT,HEAD,OPTIONS</AllowedMethods>
    <AllowedHeaders>content-type,x-ms-blob-type,x-ms-*</AllowedHeaders>
    <ExposedHeaders>etag,x-ms-*</ExposedHeaders>
    <MaxAgeInSeconds>3600</MaxAgeInSeconds>
  </CorsRule>
</Cors>`;

const CORS_OPTIONAL_NOTE =
  'Only needed if you turn on direct browser uploads. By default uploads go through our server, so you can skip CORS.';

// ------------------------------------------------------------------------------- field helpers

const f = {
  bucket: (placeholder = 'tourney-photos'): PresetField => ({
    name: 'bucket',
    label: 'Bucket name',
    type: 'text',
    placeholder,
    hint: FIELD_HINTS.bucket,
    required: true,
    pattern: '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$',
  }),
  keyPrefix: (): PresetField => ({
    name: 'keyPrefix',
    label: 'Folder (optional)',
    type: 'text',
    placeholder: 'tourney/',
    hint: FIELD_HINTS.keyPrefix,
    required: false,
  }),
  accessKeyId: (label = 'Access key ID', hint: string = FIELD_HINTS.accessKeyId): PresetField => ({
    name: 'accessKeyId',
    label,
    type: 'text',
    hint,
    required: true,
  }),
  secret: (label = 'Secret access key', hint: string = FIELD_HINTS.secretAccessKey): PresetField => ({
    name: 'secretAccessKey',
    label,
    type: 'password',
    hint,
    required: true,
    secret: true,
  }),
  publicBaseUrl: (placeholder: string, hint: string = FIELD_HINTS.publicBaseUrl): PresetField => ({
    name: 'publicBaseUrl',
    label: 'Public link address (optional)',
    type: 'url',
    placeholder,
    hint,
    required: false,
  }),
  endpoint: (placeholder: string, hint: string = FIELD_HINTS.endpoint): PresetField => ({
    name: 'endpoint',
    label: 'Endpoint',
    type: 'url',
    placeholder,
    hint,
    required: true,
  }),
  region: (placeholder: string, hint: string, suggestions?: string[], options?: { value: string; label: string }[]): PresetField => ({
    name: 'region',
    label: 'Region',
    type: options ? 'select' : 'text',
    placeholder,
    hint,
    required: true,
    ...(suggestions ? { suggestions } : {}),
    ...(options ? { options } : {}),
  }),
  addressing: (def: Addressing): PresetField => ({
    name: 'addressing',
    label: 'Use path-style addresses',
    type: 'select',
    hint: FIELD_HINTS.advanced,
    required: false,
    advanced: true,
    default: def,
    options: [
      { value: 'path', label: 'Path-style (https://endpoint/bucket/file)' },
      { value: 'virtual', label: 'Virtual-hosted (https://bucket.endpoint/file)' },
    ],
  }),
  acl: (def: boolean, hint: string = FIELD_HINTS.advanced): PresetField => ({
    name: 'aclPublicRead',
    label: 'Make each upload public (ACL)',
    type: 'toggle',
    hint,
    required: false,
    advanced: true,
    default: def,
  }),
};

// ------------------------------------------------------------------------------------ presets

const PRESETS: Record<ProviderId, ProviderPreset> = {
  r2: {
    id: 'r2',
    name: 'Cloudflare R2',
    kind: 's3',
    tier: 'launch',
    summary: 'Cheap, no download fees. Needs a Cloudflare account.',
    docsUrl: 'https://developers.cloudflare.com/r2/api/tokens/',
    badges: [{ tone: 'warning', text: 'The r2.dev link is for testing; connect a custom domain for real tournaments.' }],
    fields: [
      {
        name: 'accountId',
        label: 'Account ID',
        type: 'text',
        placeholder: '0123456789abcdef0123456789abcdef',
        hint: 'The 32-character code on the R2 Overview page. We build the endpoint from it.',
        required: true,
        pattern: '^[a-f0-9]{32}$',
      },
      {
        name: 'jurisdiction',
        label: 'Jurisdiction',
        type: 'select',
        hint: 'Only change this if you created the bucket in the EU or FedRAMP jurisdiction.',
        required: false,
        advanced: true,
        default: '',
        options: [
          { value: '', label: 'Default' },
          { value: 'eu', label: 'European Union' },
          { value: 'fedramp', label: 'FedRAMP' },
        ],
      },
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('https://photos.example.com'),
    ],
    endpoint: { template: 'https://{accountId}{jurisdictionDot}.r2.cloudflarestorage.com' },
    region: { fixed: 'auto' },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: {
      note: 'A custom domain on a Cloudflare zone (recommended) or the rate-limited r2.dev URL (testing only). Presigned links only work on the r2.cloudflarestorage.com host.',
    },
    publicAccess: { ease: 'easy', note: 'Custom domain or Public Development URL in bucket Settings.' },
    steps: [
      { n: 1, text: 'In Cloudflare, open **R2 object storage** → **Create bucket** → name it → **Create bucket**.' },
      {
        n: 2,
        text: 'Open the bucket → **Settings** → **Custom Domains** → **Add** (recommended), or **Public Development URL** → **Enable** (testing only). Copy the public address shown.',
      },
      {
        n: 3,
        text: 'Go back to **R2 object storage** → **Overview** → **Manage** next to API Tokens → **Create Account API token** → permission **Object Read & Write** → limit it to your bucket → create.',
      },
      { n: 4, text: 'Copy the **Access Key ID** and **Secret Access Key** now; the secret is shown only once. Your **Account ID** is on the R2 Overview page.' },
    ],
    pasteBack: ['Account ID', 'Bucket name', 'Access key ID', 'Secret access key', 'Public link address'],
    cors: { format: 's3-json', template: CORS_S3_JSON, note: `${CORS_OPTIONAL_NOTE} R2: bucket → Settings → CORS Policy → Add CORS policy → JSON. Origins must have no path; changes take about 30 seconds.` },
    notes: [
      'Region is always `auto`.',
      'R2 has no ACLs and no POST uploads. An expired presigned URL returns 403 without CORS headers.',
      'The Cloudflare docs do not name the bucket-scope control in the token dialog.',
    ],
    unverified: [],
  },

  aws: {
    id: 'aws',
    name: 'Amazon S3',
    kind: 's3',
    tier: 'launch',
    summary: 'The original. You pay for downloads, so a CDN in front helps.',
    docsUrl: 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteAccessPermissionsReqd.html',
    badges: [{ tone: 'info', text: 'Buckets are private by default; private links work without changing that.' }],
    fields: [
      f.region('eu-west-2', 'The region you picked when creating the bucket, e.g. `eu-west-2`.', [
        'us-east-1',
        'us-east-2',
        'us-west-1',
        'us-west-2',
        'ca-central-1',
        'eu-west-1',
        'eu-west-2',
        'eu-west-3',
        'eu-central-1',
        'eu-north-1',
        'ap-south-1',
        'ap-southeast-1',
        'ap-southeast-2',
        'ap-northeast-1',
        'sa-east-1',
      ]),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('https://tourney-photos.s3.eu-west-2.amazonaws.com'),
      f.addressing('virtual'),
    ],
    endpoint: { template: 'https://s3.{region}.amazonaws.com', unverified: true },
    region: { fromField: 'region' },
    addressing: 'virtual',
    aclPublicRead: false,
    publicUrl: {
      template: 'https://{bucket}.s3.{region}.amazonaws.com',
      unverified: true,
      note: 'Or your CloudFront domain.',
    },
    publicAccess: {
      ease: 'manual',
      note: 'Block Public Access is on by default, and the account-level setting silently overrides the bucket.',
    },
    steps: [
      { n: 1, text: 'Open the S3 console → **Create bucket**. Pick a **Region** close to your players and a name (lowercase, no dots) → **Create bucket**.', unverified: true },
      { n: 2, text: 'Open IAM → **Policies** → **Create policy** → **JSON** → paste the policy below (we filled in your bucket) → name it `tourney-uploads` → **Create policy**.' },
      { n: 3, text: 'IAM → **Users** → **Create user** (name `tourney-app`, no console access) → **Attach policies directly** → tick `tourney-uploads` → **Create user**.' },
      {
        n: 4,
        text: 'Open the user → **Security credentials** → **Create access key** → choose "Application running outside AWS" → copy the **Access key** and **Secret access key**. The secret is shown only once.',
        unverified: true,
      },
      {
        n: 5,
        text: 'Optional, public images: bucket → **Permissions** → **Block public access** → **Edit** → untick **Block all public access** → save, then **Bucket policy** → **Edit** → paste the public-read policy. Skip this and we use private links.',
      },
    ],
    pasteBack: ['Region', 'Bucket name', 'Access key ID', 'Secret access key', 'Public link address (or blank)'],
    policy: { format: 'aws-iam-json', template: AWS_POLICY, note: 'Put, Get and Delete on your folder plus List for the connection test. Nothing else.' },
    publicPolicy: { format: 'aws-iam-json', template: AWS_PUBLIC_POLICY, note: 'Only if you want public photo links.' },
    cors: { format: 's3-json', template: CORS_S3_JSON, note: `${CORS_OPTIONAL_NOTE} Bucket → Permissions → CORS → Edit.` },
    notes: [
      'New buckets have ACLs disabled; we never send ACL headers to AWS.',
      'A cross-account IAM role with an external ID is safer than long-lived keys; planned for a later phase.',
    ],
    unverified: ['Virtual-hosted addressing preference for 2026', 'Endpoint and public URL formats', 'Console labels in steps 1 and 4'],
  },

  b2: {
    id: 'b2',
    name: 'Backblaze B2',
    kind: 's3',
    tier: 'launch',
    summary: 'Cheapest paid option; free downloads through Cloudflare.',
    docsUrl: 'https://www.backblaze.com/docs/cloud-storage-create-and-manage-app-keys',
    badges: [{ tone: 'warning', text: 'Public buckets require a verified email and payment method.' }],
    fields: [
      f.endpoint('https://s3.us-west-004.backblazeb2.com', "The Endpoint on your bucket's card, with https:// in front. We read the region from it."),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId('keyID', 'The keyID from the Application Keys page. This is not a secret.'),
      f.secret('applicationKey', 'Shown only once when you created the key. We encrypt it and never show it again.'),
      f.publicBaseUrl('https://photos.example.com'),
    ],
    endpoint: { fromField: true },
    region: { fromEndpoint: '^s3\\.([a-z]{2}-[a-z]+-\\d{3})\\.backblazeb2\\.com$' },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { template: 'https://{bucket}.s3.{region}.backblazeb2.com', unverified: true, note: 'Or a CDN / custom domain.' },
    publicAccess: { ease: 'manual', note: 'Bucket type Public; the first public bucket needs payment history.' },
    steps: [
      {
        n: 1,
        text: '**Buckets** → **Create a Bucket** → name → set **Files in Bucket are** to **Private** (or **Public** for public photo links) → **Create a Bucket**. Note the **Endpoint** on the bucket card.',
        unverified: true,
      },
      {
        n: 2,
        text: '**Application Keys** → **Add a New Application Key** → name `tourney-app` → **Allow Access to Bucket(s)**: your bucket → **Read and Write** → **Create New Key**.',
      },
      { n: 3, text: 'Copy the **keyID** and **applicationKey** now. The second one is never shown again.' },
    ],
    pasteBack: ['Endpoint', 'Bucket name', 'keyID', 'applicationKey'],
    cors: {
      format: 's3-xml',
      template: CORS_S3_XML,
      note: `${CORS_OPTIONAL_NOTE} B2 keeps native and S3 CORS rules separately; set the S3 rule. MaxAge 0–86400.`,
    },
    notes: [
      'We never call ListBuckets (it needs "Allow List All Bucket Names").',
      'B2 has no object ACLs; public or private is set per bucket.',
    ],
    unverified: ['Bucket-create dialog labels', 'Public URL format', 'Whether the master application key works with the S3 API'],
  },

  wasabi: {
    id: 'wasabi',
    name: 'Wasabi',
    kind: 's3',
    tier: 'launch',
    summary: 'No download fees. Works in private mode out of the box.',
    docsUrl: 'https://docs.wasabi.com/docs/how-to-separate-access-at-a-bucket-level',
    badges: [
      {
        tone: 'warning',
        text: 'Public links need a support ticket on newer accounts; private mode works without it. Deleted files are billed for 90 days.',
      },
    ],
    fields: [
      f.region('eu-central-1', "Your bucket's region. We build the endpoint `s3.<region>.wasabisys.com` from it.", [
        'us-east-1',
        'us-east-2',
        'us-central-1',
        'us-west-1',
        'ca-central-1',
        'eu-central-1',
        'eu-central-2',
        'eu-west-1',
        'eu-west-2',
        'eu-south-1',
        'ap-northeast-1',
        'ap-northeast-2',
        'ap-southeast-1',
        'ap-southeast-2',
      ]),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('', 'Leave blank to use private links (recommended for Wasabi). Fill in only if Wasabi enabled public access or you use a CDN.'),
    ],
    endpoint: { template: 'https://s3.{region}.wasabisys.com' },
    region: { fromField: 'region', unverified: true },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { note: 'Usually blank: private links.' },
    publicAccess: { ease: 'support_ticket', note: 'Accounts created after 13 March 2023 cannot enable public access; trials never.' },
    steps: [
      { n: 1, text: 'Wasabi Console → **Buckets** → **Create Bucket** → name and region → create.' },
      { n: 2, text: '**Policies** → **Create Policy** → name `tourney-app` → paste the policy below → save.' },
      { n: 3, text: '**Users** → **Create User** → tick programmatic (API) access → attach the `tourney-app` policy → create → copy the access key and secret key.', unverified: true },
      { n: 4, text: 'Public images: on accounts newer than March 2023, leave the bucket private (we use private links) or ask Wasabi Support for public access.' },
    ],
    pasteBack: ['Region', 'Bucket name', 'Access key', 'Secret key'],
    policy: { format: 'aws-iam-json', template: AWS_POLICY, note: "Narrower than Wasabi's own example (which uses s3:* and ListAllMyBuckets for console use)." },
    cors: { format: 's3-json', template: CORS_S3_JSON, note: `${CORS_OPTIONAL_NOTE} Bucket → Permissions tab. Wasabi's docs conflict on API support.`, unverified: true },
    notes: [
      'Use the endpoint for your bucket’s region: with the wrong one, downloads work but uploads and deletes fail.',
      'Overwrite stable keys rather than deleting and re-uploading: deleted data is billed for 90 days.',
    ],
    unverified: ['Region list', 'Programmatic-access checkbox label', '1 TB minimum charge'],
  },

  spaces: {
    id: 'spaces',
    name: 'DigitalOcean Spaces',
    kind: 's3',
    tier: 'launch',
    summary: 'Flat monthly price with a built-in CDN.',
    docsUrl: 'https://docs.digitalocean.com/products/spaces/how-to/manage-access/',
    badges: [],
    fields: [
      f.region('fra1', 'The datacenter of your bucket, e.g. `fra1` or `nyc3`.', ['nyc3', 'sfo3', 'ams3', 'fra1', 'sgp1', 'syd1', 'blr1', 'lon1', 'tor1', 'atl1']),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('https://tourney-photos.fra1.cdn.digitaloceanspaces.com', 'Your CDN or bucket address, so photos can be viewed directly. Leave blank for private links.'),
      f.acl(true, 'Spaces limited-access keys cannot use a bucket policy, so each upload is marked public. Turn off to keep photos private.'),
    ],
    endpoint: { template: 'https://{region}.digitaloceanspaces.com', unverified: true },
    region: { fromField: 'region', unverified: true },
    addressing: 'path',
    aclPublicRead: true,
    publicUrl: { template: 'https://{bucket}.{region}.cdn.digitaloceanspaces.com', unverified: true, note: 'Or `https://<bucket>.<region>.digitaloceanspaces.com` without the CDN.' },
    publicAccess: { ease: 'easy', note: 'Per-object public-read ACL (sent and signed on upload) or the CDN.' },
    steps: [
      { n: 1, text: '**Spaces Object Storage** → **Create Bucket** → pick a datacenter region → (optional) **Enable CDN** → name → create.', unverified: true },
      {
        n: 2,
        text: '**Access Keys** → **Create Access Key** → **Limited access** → tick your bucket → **Read/Write/Delete** → **Create Access Key** → copy both values now.',
      },
      { n: 3, text: 'Bucket → **Settings** → **File Listing** → **Restricted**.' },
    ],
    pasteBack: ['Region', 'Bucket name', 'Access key', 'Secret key', 'CDN address (or blank)'],
    cors: {
      format: 's3-xml',
      template: CORS_S3_XML,
      note: `${CORS_OPTIONAL_NOTE} Bucket → Settings → CORS Configurations → Add, or \`s3cmd setcors\` with this XML. Purge the CDN after changing it.`,
    },
    notes: ['A limited-access key cannot be used on a bucket that has a bucket policy.'],
    unverified: ['Endpoint format', 'Whether the SigV4 region should be the slug or `us-east-1`', 'Public URL formats', 'Bucket-create labels', 'That the public-read ACL is required for public photos'],
  },

  gcs: {
    id: 'gcs',
    name: 'Google Cloud Storage',
    kind: 's3',
    tier: 'experimental',
    summary: 'Uses the S3-compatible XML API with an HMAC key.',
    docsUrl: 'https://docs.cloud.google.com/storage/docs/authentication/managing-hmackeys',
    badges: [
      { tone: 'warning', text: 'Experimental: not yet confirmed working with our uploader.' },
      { tone: 'info', text: 'New keys take up to a minute to start working.' },
    ],
    fields: [
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId('Access key', 'The HMAC access key from Settings → Interoperability.'),
      f.secret('Secret', 'Shown only once when you created the HMAC key. We encrypt it and never show it again.'),
      f.publicBaseUrl('https://storage.googleapis.com/tourney-photos'),
    ],
    endpoint: { template: 'https://storage.googleapis.com' },
    region: { fixed: 'auto', unverified: true },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { template: 'https://storage.googleapis.com/{bucket}', unverified: true, note: "The object's Copy URL in the console." },
    publicAccess: { ease: 'manual', note: 'Grant allUsers Storage Object Viewer; fails under public access prevention.' },
    steps: [
      {
        n: 1,
        text: 'Cloud console → **Cloud Storage** → **Buckets** → **Create** → name → location → keep **Uniform** access; untick **Enforce public access prevention** if photos should be public → **Create**.',
        unverified: true,
      },
      { n: 2, text: '**IAM & Admin** → **Service accounts** → **Create service account** `tourney-app`, with no project roles.', unverified: true },
      { n: 3, text: 'Bucket → **Permissions** → **Grant access** → the service account → role **Storage Object User** → **Save**.', unverified: true },
      { n: 4, text: 'Optional, public photos: **Grant access** → `allUsers` → **Storage Object Viewer** → **Allow public access**.' },
      { n: 5, text: '**Cloud Storage** → **Settings** → **Interoperability** → **Create a key for a service account** → pick `tourney-app` → copy the **Access key** and **Secret**.' },
    ],
    pasteBack: ['Bucket name', 'Access key', 'Secret'],
    cors: {
      format: 'gcs-json',
      template: CORS_GCS_JSON,
      note: `${CORS_OPTIONAL_NOTE} Save as cors.json and run \`gcloud storage buckets update gs://<BUCKET> --cors-file=cors.json\`.`,
    },
    notes: ['Org policies can block HMAC key creation.', 'aws4fetch was reported failing on GCS; root cause unknown. Gated until a live test passes.'],
    unverified: ['Region `auto`', 'Least-privilege role (roles/storage.objectUser)', 'Bucket-create and service-account labels', 'Public URL format'],
  },

  minio: {
    id: 'minio',
    name: 'MinIO (self-hosted)',
    kind: 's3',
    tier: 'second',
    summary: 'Your own server. It must have a public https name.',
    docsUrl: 'https://docs.joinmastodon.org/admin/optional/object-storage/',
    badges: [{ tone: 'info', text: 'For technical users.' }],
    fields: [
      f.endpoint('https://minio.example.com', 'Your server’s public https address (a DNS name, not an IP). Ports 443, 8443 or 9000 only.'),
      f.region('us-east-1', 'Leave as `us-east-1` unless you configured a region on the server.'),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId('Access key (user)'),
      f.secret('Secret key'),
      f.publicBaseUrl('https://minio.example.com/tourney'),
    ],
    endpoint: { fromField: true },
    region: { default: 'us-east-1', fromField: 'region', unverified: true },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { template: '{endpoint}/{bucket}', note: 'Needs an anonymous download policy on the bucket or prefix.' },
    publicAccess: { ease: 'manual', note: '`mc anonymous set download` on a public prefix.' },
    steps: [
      {
        n: 1,
        text: 'Create a bucket, a least-privilege policy, and an app user with `mc` (the Community Edition web console no longer manages users):',
        code: `mc alias set myminio https://minio.example.com ADMIN_KEY ADMIN_SECRET
mc mb myminio/<BUCKET>
# policy.json = the policy below
mc admin policy create myminio tourney-rw policy.json
mc admin user add myminio tourney-app 'LONG-RANDOM-SECRET'
mc admin policy attach myminio tourney-rw --user tourney-app
mc anonymous set download myminio/<BUCKET>/public   # optional: public read on a prefix only`,
        unverified: true,
      },
      { n: 2, text: 'Make sure the server is reachable at a public DNS name over https (for example behind Cloudflare Tunnel). IP addresses are not allowed.' },
    ],
    pasteBack: ['Endpoint', 'Bucket name', 'User', 'Secret'],
    policy: { format: 'aws-iam-json', template: AWS_POLICY, note: 'MinIO accepts the same JSON as AWS.' },
    cors: { format: 's3-xml', template: CORS_S3_XML, note: `${CORS_OPTIONAL_NOTE} MinIO has historically set CORS server-wide, so usually no step is needed.`, unverified: true },
    notes: ['MinIO Community Edition is in maintenance mode since December 2025.'],
    unverified: ['`mc` command syntax against current docs', 'Default region', 'Per-bucket CORS behaviour'],
  },

  supabase: {
    id: 'supabase',
    name: 'Supabase Storage',
    kind: 's3',
    tier: 'second',
    summary: 'Uses your Supabase project’s S3 connection.',
    docsUrl: 'https://supabase.com/docs/guides/storage/s3/authentication',
    badges: [{ tone: 'warning', text: 'This key can read and delete files in every bucket in your Supabase project.' }],
    fields: [
      {
        name: 'projectRef',
        label: 'Project ref',
        type: 'text',
        placeholder: 'abcdefghijklmnopqrst',
        hint: 'The 20-letter code in your project URL (https://<ref>.supabase.co).',
        required: true,
        pattern: '^[a-z0-9]{20}$',
      },
      f.region('eu-central-1', 'The Region shown on the Storage → Settings → S3 connection page.'),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/tourney-photos'),
    ],
    endpoint: { template: 'https://{projectRef}.storage.supabase.co/storage/v1/s3' },
    region: { fromField: 'region' },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { template: 'https://{projectRef}.supabase.co/storage/v1/object/public/{bucket}', unverified: true, note: 'Works when the bucket is Public.' },
    publicAccess: { ease: 'easy', note: '"Public bucket" flag.' },
    steps: [
      { n: 1, text: 'Supabase project → **Storage** → **New bucket** → name → turn on **Public bucket** → create.', unverified: true },
      {
        n: 2,
        text: '**Storage** → **Settings** → enable the S3 connection → **New access key** → copy the **Access key ID** and **Secret access key**, plus the **Region** shown there.',
        unverified: true,
      },
      { n: 3, text: 'Consider a separate Supabase project just for the tournament: these keys reach every bucket in the project.' },
    ],
    pasteBack: ['Project ref', 'Region', 'Bucket name', 'Access key ID', 'Secret access key'],
    cors: { format: 'none', note: 'Supabase does not support bucket CORS over S3. Uploads go through our server, which needs none.' },
    notes: ['Keys bypass row-level security: server-side only.', 'No checksums, no Content-MD5, no ACL headers (we send none).'],
    unverified: ['Dashboard labels', 'Public URL format', 'Plan storage limits (not researched)'],
  },

  hetzner: {
    id: 'hetzner',
    name: 'Hetzner Object Storage',
    kind: 's3',
    tier: 'second',
    summary: 'EU-hosted, simple pricing.',
    docsUrl: 'https://docs.hetzner.com/storage/object-storage/getting-started/using-s3-api-tools',
    badges: [],
    fields: [
      f.region('fsn1', 'The location of your bucket.', undefined, [
        { value: 'fsn1', label: 'Falkenstein (fsn1)' },
        { value: 'nbg1', label: 'Nuremberg (nbg1)' },
        { value: 'hel1', label: 'Helsinki (hel1)' },
      ]),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('https://tourney-photos.fsn1.your-objectstorage.com'),
    ],
    endpoint: { template: 'https://{region}.your-objectstorage.com' },
    region: { fromField: 'region' },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { template: 'https://{bucket}.{region}.your-objectstorage.com', unverified: true, note: 'When the bucket visibility is public.' },
    publicAccess: { ease: 'easy', note: 'Per-bucket visibility.' },
    steps: [
      { n: 1, text: 'Hetzner Console → **Object Storage** → **Create Bucket** → pick a location → choose visibility → create.', unverified: true },
      { n: 2, text: 'Generate **S3 credentials** for the project and copy the access key and secret key (the secret is shown once).', unverified: true },
    ],
    pasteBack: ['Location', 'Bucket name', 'Access key', 'Secret key'],
    cors: {
      format: 's3-xml',
      template: CORS_S3_XML,
      note: `${CORS_OPTIONAL_NOTE} See https://docs.hetzner.com/storage/object-storage/howto-protect-objects/cors/`,
    },
    notes: ['The endpoint must include the location.'],
    unverified: ['Console labels', 'Key scoping', 'Public URL format'],
  },

  oci: {
    id: 'oci',
    name: 'Oracle Cloud (OCI)',
    kind: 's3',
    tier: 'experimental',
    summary: 'OCI Object Storage through its S3 compatibility API.',
    docsUrl: 'https://docs.oracle.com/en-us/iaas/Content/Object/Tasks/s3compatibleapi.htm',
    badges: [{ tone: 'info', text: 'For technical users.' }],
    fields: [
      {
        name: 'namespace',
        label: 'Object Storage namespace',
        type: 'text',
        placeholder: 'axaxnpcrorw5',
        hint: 'Shown on your tenancy details page.',
        required: true,
        pattern: '^[a-z0-9-]{1,64}$',
      },
      f.region('us-ashburn-1', 'Your OCI region id, e.g. `us-ashburn-1`.'),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId('Access key', 'The Access Key of your Customer Secret Key.'),
      f.secret('Secret key', 'Shown only once when you generated the Customer Secret Key.'),
      f.publicBaseUrl(''),
    ],
    endpoint: { template: 'https://{namespace}.compat.objectstorage.{region}.oci.customer-oci.com' },
    region: { fromField: 'region' },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { note: 'Bucket visibility or pre-authenticated requests.' },
    publicAccess: { ease: 'manual', note: 'Bucket visibility or PARs.' },
    steps: [
      { n: 1, text: 'Console → **Storage** → **Buckets** → **Create Bucket** in your compartment.', unverified: true },
      { n: 2, text: 'Your profile → **Customer Secret Keys** → **Generate Secret Key** → copy the secret (shown once) and the Access Key.', unverified: true },
      { n: 3, text: 'Note your **Object Storage namespace** and region id.', unverified: true },
      { n: 4, text: 'Give the user an IAM policy that allows managing objects in that bucket only.', unverified: true },
    ],
    pasteBack: ['Namespace', 'Region', 'Bucket name', 'Access key', 'Secret key'],
    cors: { format: 'none', note: 'Unknown for OCI. Uploads go through our server, which needs none.' },
    notes: ['No object ACLs. `us-east-1` works only in the home region; use your real region id.'],
    unverified: ['All console steps', 'CORS support'],
  },

  linode: {
    id: 'linode',
    name: 'Akamai (Linode) Object Storage',
    kind: 's3',
    tier: 'experimental',
    summary: 'Treated as Other S3-compatible with the endpoint pre-filled.',
    docsUrl: 'https://techdocs.akamai.com/cloud-computing/docs/cors-policies-and-object-storage',
    badges: [],
    fields: [
      f.region('us-east-1', 'Your bucket’s region or cluster id, e.g. `us-east-1` or `fr-par-1`.'),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl(''),
    ],
    endpoint: { template: 'https://{region}.linodeobjects.com', unverified: true },
    region: { fromField: 'region', unverified: true },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { note: 'ACL or bucket policy.' },
    publicAccess: { ease: 'manual', note: 'ACL or bucket policy.' },
    steps: [
      { n: 1, text: 'Cloud Manager → **Object Storage** → **Create Bucket** → pick a region.', unverified: true },
      { n: 2, text: '**Access Keys** → **Create Access Key** → **Limited Access** → Read/Write on your bucket → copy both keys.', unverified: true },
    ],
    pasteBack: ['Region', 'Bucket name', 'Access key', 'Secret key'],
    cors: { format: 's3-xml', template: CORS_S3_XML, note: CORS_OPTIONAL_NOTE },
    notes: ['From prior knowledge only.'],
    unverified: ['Endpoint format', 'All console steps'],
  },

  scaleway: {
    id: 'scaleway',
    name: 'Scaleway Object Storage',
    kind: 's3',
    tier: 'experimental',
    summary: 'Treated as Other S3-compatible with the endpoint pre-filled.',
    docsUrl: 'https://www.scaleway.com/en/docs/object-storage/',
    badges: [],
    fields: [
      f.region('fr-par', 'Your bucket’s region.', undefined, [
        { value: 'fr-par', label: 'Paris (fr-par)' },
        { value: 'nl-ams', label: 'Amsterdam (nl-ams)' },
        { value: 'pl-waw', label: 'Warsaw (pl-waw)' },
      ]),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl(''),
    ],
    endpoint: { template: 'https://s3.{region}.scw.cloud', unverified: true },
    region: { fromField: 'region', unverified: true },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { note: 'ACL or bucket policy.' },
    publicAccess: { ease: 'manual', note: 'ACL or bucket policy.' },
    steps: [
      { n: 1, text: 'Console → **Object Storage** → **Create bucket** → pick a region.', unverified: true },
      { n: 2, text: '**IAM** → **API keys** → **Generate an API key** for an application allowed to use Object Storage → copy the access key and secret.', unverified: true },
    ],
    pasteBack: ['Region', 'Bucket name', 'Access key', 'Secret key'],
    cors: { format: 's3-xml', template: CORS_S3_XML, note: CORS_OPTIONAL_NOTE, unverified: true },
    notes: ['From prior knowledge only.'],
    unverified: ['Endpoint format', 'All console steps', 'Key scoping'],
  },

  generic: {
    id: 'generic',
    name: 'Other S3-compatible',
    kind: 's3',
    tier: 'second',
    summary: 'Any service that speaks the S3 API (IDrive e2, Ceph, Garage, SeaweedFS…).',
    docsUrl: 'https://docs.joinmastodon.org/admin/optional/object-storage/',
    badges: [{ tone: 'info', text: 'For technical users.' }],
    fields: [
      f.endpoint('https://s3.example.com'),
      f.region('us-east-1', 'The region your provider tells you to use. Many accept `us-east-1`.'),
      f.bucket(),
      f.keyPrefix(),
      f.accessKeyId(),
      f.secret(),
      f.publicBaseUrl('https://photos.example.com'),
      f.addressing('path'),
      f.acl(false),
    ],
    endpoint: { fromField: true },
    region: { default: 'us-east-1', fromField: 'region' },
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { note: 'Your provider’s public bucket address or a CDN.' },
    publicAccess: { ease: 'manual', note: 'Depends on the provider.' },
    steps: [
      { n: 1, text: 'Create a bucket in your provider’s dashboard.' },
      { n: 2, text: 'Create an access key limited to that bucket with read, write, delete and list permissions. Copy both values (the secret is usually shown once).' },
      { n: 3, text: 'Find the S3 endpoint (https://…, without the bucket name) and the region in your provider’s documentation.' },
      { n: 4, text: 'Paste everything below. Only change the Advanced options if your provider’s guide says so.' },
    ],
    pasteBack: ['Endpoint', 'Region', 'Bucket name', 'Access key', 'Secret key'],
    policy: { format: 'aws-iam-json', template: AWS_POLICY, note: 'If your provider accepts AWS-style policies.' },
    cors: { format: 's3-xml', template: CORS_S3_XML, note: CORS_OPTIONAL_NOTE },
    notes: ['Owner-only and rate-limited more strictly, because the endpoint is open-ended.'],
    unverified: [],
  },

  azure: {
    id: 'azure',
    name: 'Azure Blob Storage',
    kind: 'azure',
    tier: 'experimental',
    summary: 'Not S3: uses a separate adapter and a SAS access link.',
    docsUrl: 'https://learn.microsoft.com/en-us/azure/storage/blobs/anonymous-read-access-configure',
    badges: [
      { tone: 'warning', text: 'Experimental: not yet tested against a real Azure account.' },
      { tone: 'info', text: 'Your access link expires; we’ll remind you before it does.' },
    ],
    fields: [
      {
        name: 'accountName',
        label: 'Storage account name',
        type: 'text',
        placeholder: 'tourneyphotos',
        hint: 'The name of your storage account: 3–24 lowercase letters and numbers.',
        required: true,
        pattern: '^[a-z0-9]{3,24}$',
      },
      {
        name: 'container',
        label: 'Container',
        type: 'text',
        placeholder: 'tourney',
        hint: 'The container you created for the tournament.',
        required: true,
        pattern: '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$',
      },
      f.keyPrefix(),
      {
        name: 'sasToken',
        label: 'Blob SAS URL or token',
        type: 'password',
        hint: 'Paste the Blob SAS URL from "Generate SAS". We encrypt it and never show it again.',
        required: true,
        secret: true,
      },
      f.publicBaseUrl('https://tourneyphotos.blob.core.windows.net/tourney'),
    ],
    endpoint: { template: 'https://{accountName}.blob.core.windows.net' },
    region: {},
    addressing: 'path',
    aclPublicRead: false,
    publicUrl: { template: 'https://{accountName}.blob.core.windows.net/{container}', unverified: true, note: 'Needs both anonymous-access switches.' },
    publicAccess: { ease: 'manual', note: 'Account switch and container level both needed; changes take up to 30 seconds.' },
    steps: [
      { n: 1, text: 'Azure portal → **Storage accounts** → **Create** → pick a resource group, name and region → **Review + create**.' },
      { n: 2, text: 'Storage account → **Data storage** → **Containers** → **+ Container** → name `tourney` → create.' },
      {
        n: 3,
        text: 'Optional, public photos: **Settings** → **Configuration** → **Allow Blob anonymous access** = **Enabled** → **Save**. Then **Containers** → tick `tourney` → **Change access level** → **Blob** → **OK**.',
      },
      {
        n: 4,
        text: '**Containers** → `tourney` → **…** → **Generate SAS** → Permissions: **Read, Add, Create, Write, Delete, List** → set a long **Expiry** (put a reminder in your calendar) → **Allowed protocols: HTTPS only** → **Generate SAS token and URL** → copy the **Blob SAS URL**.',
        unverified: true,
      },
    ],
    pasteBack: ['Storage account name', 'Container', 'Blob SAS URL'],
    cors: {
      format: 'azure-xml',
      template: CORS_AZURE_XML,
      note: `${CORS_OPTIONAL_NOTE} Azure CORS is account-wide (Blob service), at most 5 rules, and preflights are billed.`,
      unverified: true,
    },
    notes: ['Every upload sends `x-ms-blob-type: BlockBlob`.', 'With a SAS only, we cannot mint per-photo private links; use public access or the Worker proxy.'],
    unverified: ['SAS permission letters needed for Put Blob', 'Portal CORS blade name', 'Public URL format', 'The whole driver against a live account'],
  },
};

const ORDER: ProviderId[] = ['r2', 'b2', 'aws', 'spaces', 'wasabi', 'supabase', 'hetzner', 'minio', 'generic', 'gcs', 'oci', 'linode', 'scaleway', 'azure'];

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** The preset for one provider (a fresh copy, safe to mutate). */
export function providerPreset(provider: ProviderId): ProviderPreset {
  const p = PRESETS[provider];
  if (!p) throw new StorageError({ code: 'misconfig', hint: 'unsupported', op: 'preset' });
  return clone(p);
}

/** All presets in picker order (launch tier first). */
export function listProviderPresets(o: { includeExperimental?: boolean } = {}): ProviderPreset[] {
  return ORDER.map((id) => PRESETS[id]).filter((p) => o.includeExperimental !== false || p.tier !== 'experimental').map(clone);
}

// ----------------------------------------------------------------------------- render helpers

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => values[k] ?? '');
}

/** Least-privilege policy JSON with the bucket and folder filled in (null when the provider has none). */
export function renderPolicy(provider: ProviderId, o: { bucket: string; keyPrefix?: string }): string | null {
  const p = PRESETS[provider]?.policy;
  if (!p) return null;
  const prefix = normalizePrefix(o.keyPrefix);
  let out = p.template.replaceAll('<BUCKET>', o.bucket).replaceAll('<PREFIX>', prefix);
  if (!prefix) {
    // No folder: drop the prefix condition so List works on the whole bucket.
    out = out.replace(/,\s*\n\s*"Condition": \{ "StringLike": \{ "s3:prefix": \["\*"\] \} \}/, '');
  }
  return out;
}

export function renderPublicPolicy(provider: ProviderId, o: { bucket: string; keyPrefix?: string }): string | null {
  const p = PRESETS[provider]?.publicPolicy;
  if (!p) return null;
  return p.template.replaceAll('<BUCKET>', o.bucket).replaceAll('<PREFIX>', normalizePrefix(o.keyPrefix));
}

/** CORS snippet in the provider's own format with the app origin filled in. */
export function renderCorsSnippet(provider: ProviderId, appOrigin: string): { format: CorsFormat; snippet: string | null; note: string } {
  const c = PRESETS[provider].cors;
  let origin: string;
  try {
    origin = new URL(appOrigin).origin;
  } catch {
    throw new StorageError({ code: 'invalid', hint: 'invalid_request', op: 'cors-snippet' });
  }
  return { format: c.format, snippet: c.template ? c.template.replaceAll('<APP_ORIGIN>', origin) : null, note: c.note };
}

// ------------------------------------------------------------------------ input -> StorageConfig

export interface PresetInput {
  accountId?: string;
  jurisdiction?: string;
  endpoint?: string;
  region?: string;
  projectRef?: string;
  namespace?: string;
  bucket?: string;
  keyPrefix?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  publicBaseUrl?: string;
  addressing?: Addressing;
  aclPublicRead?: boolean;
  accountName?: string;
  container?: string;
  sasToken?: string;
}

export interface BuildOptions {
  /** The app's own hosts, blocked as endpoints. */
  blockedHosts?: string[];
  /** TESTS ONLY. */
  allowInsecureHttp?: boolean;
}

function bad(hint: Parameters<typeof err>[0], params?: Record<string, string>) {
  return err(hint, params);
}

function err(
  hint: 'endpoint_invalid' | 'wrong_region' | 'no_such_bucket' | 'invalid_access_key' | 'invalid_request',
  params?: Record<string, string>,
): { ok: false; error: StorageError } {
  const code = hint === 'invalid_access_key' ? 'auth' : 'misconfig';
  return { ok: false, error: new StorageError({ code, hint, hintParams: params, op: 'config' }) };
}

/** Pasted keys often carry spaces or line breaks; keys never contain whitespace. */
function cleanKey(v: string | undefined): string {
  return (v ?? '').replace(/\s+/g, '');
}

/**
 * Turns the organiser's answers into a validated config: derives the endpoint and region,
 * cleans pasted keys, runs the SSRF validator on the endpoint and public URL.
 */
export function buildStorageConfig(
  provider: ProviderId,
  input: PresetInput,
  o: BuildOptions = {},
): Result<S3Config | AzureConfig, StorageError> {
  const preset = PRESETS[provider];
  if (!preset) return bad('invalid_request');
  const t = (v: string | undefined) => (v ?? '').trim();

  let publicBaseUrl: string | undefined;
  if (t(input.publicBaseUrl)) {
    const pv = validateEndpoint(t(input.publicBaseUrl), {
      purpose: 'publicBaseUrl',
      blockedHosts: o.blockedHosts,
      allowInsecureHttp: o.allowInsecureHttp,
    });
    if (!pv.ok) return pv;
    publicBaseUrl = pv.value;
  }
  let keyPrefix: string;
  try {
    keyPrefix = normalizePrefix(t(input.keyPrefix));
  } catch {
    return bad('invalid_request');
  }

  if (preset.kind === 'azure') {
    const accountName = t(input.accountName).toLowerCase();
    const container = t(input.container).toLowerCase();
    const sas = t(input.sasToken);
    if (!/^[a-z0-9]{3,24}$/.test(accountName)) return bad('endpoint_invalid');
    if (!container) return bad('no_such_bucket');
    if (!/[?&]?sig=/.test(sas)) return bad('invalid_access_key');
    // A pasted Blob SAS URL must point at this account.
    if (/^https?:/i.test(sas)) {
      try {
        if (new URL(sas).hostname !== `${accountName}.blob.core.windows.net`) return bad('endpoint_invalid');
      } catch {
        return bad('endpoint_invalid');
      }
    }
    return {
      ok: true,
      value: { kind: 'azure', accountName, container, auth: { type: 'sas', sasToken: sas }, keyPrefix, publicBaseUrl },
    };
  }

  const values: Record<string, string> = {
    accountId: t(input.accountId).toLowerCase(),
    jurisdictionDot: t(input.jurisdiction) ? `.${t(input.jurisdiction).toLowerCase()}` : '',
    region: t(input.region),
    projectRef: t(input.projectRef).toLowerCase(),
    namespace: t(input.namespace).toLowerCase(),
    bucket: t(input.bucket),
  };
  if (!values.bucket) return bad('no_such_bucket');
  for (const field of preset.fields) {
    if (!field.required) continue;
    const name = field.name as keyof PresetInput;
    if (name === 'secretAccessKey' || name === 'accessKeyId') continue;
    if (!t(input[name] as string | undefined) && !(name === 'region' && preset.region.default)) {
      return name === 'region' ? bad('wrong_region') : bad('endpoint_invalid');
    }
  }
  if (values.jurisdictionDot && !['.eu', '.fedramp'].includes(values.jurisdictionDot)) return bad('endpoint_invalid');

  let rawEndpoint: string;
  if (preset.endpoint.fromField) rawEndpoint = t(input.endpoint);
  else {
    if (!values.region && preset.region.default) values.region = preset.region.default;
    rawEndpoint = fill(preset.endpoint.template!, values);
  }
  const ev = validateEndpoint(rawEndpoint, {
    provider,
    bucket: values.bucket,
    blockedHosts: o.blockedHosts,
    allowInsecureHttp: o.allowInsecureHttp,
  });
  if (!ev.ok) return ev;

  let region: string | undefined = preset.region.fixed;
  if (!region && preset.region.fromEndpoint) {
    region = new RegExp(preset.region.fromEndpoint).exec(new URL(ev.value).hostname)?.[1];
  }
  if (!region) region = values.region || preset.region.default;
  if (!region || !/^[a-z0-9-]{2,40}$/i.test(region)) return bad('wrong_region');

  const accessKeyId = cleanKey(input.accessKeyId);
  const secretAccessKey = cleanKey(input.secretAccessKey);
  if (!accessKeyId || !secretAccessKey) return bad('invalid_access_key');

  const config: S3Config = {
    kind: 's3',
    provider: provider as S3Provider,
    endpoint: ev.value,
    region,
    addressing: input.addressing ?? preset.addressing,
    bucket: values.bucket,
    accessKeyId,
    secretAccessKey,
    keyPrefix,
    ...(publicBaseUrl ? { publicBaseUrl } : {}),
    // Spaces marks uploads public only when the organiser wants public links.
    aclPublicRead: input.aclPublicRead ?? (preset.aclPublicRead && !!publicBaseUrl),
  };
  return { ok: true, value: config };
}

/** Facts the drivers use, re-exported for the UI (tier, CORS API support, host allowlist). */
export function providerFacts(provider: ProviderId) {
  const f = PROVIDER_FACTS[provider];
  return { tier: f.tier, experimental: f.experimental, bucketCorsApi: f.bucketCorsApi };
}
