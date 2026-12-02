import type { ProviderId } from './types.js';

export type SupportTier = 'launch' | 'second' | 'experimental';

export interface ProviderFacts {
  tier: SupportTier;
  /** Not yet proven by a live test; drivers report `experimental: true`. */
  experimental: boolean;
  /** Accepts PutBucketCors (the app could apply the CORS rule itself with a config-capable key). */
  bucketCorsApi: boolean;
  /**
   * Hostnames the provider's endpoint must match (an allowlist, so only "Other S3-compatible" and
   * MinIO are open-ended). `null` = any public hostname.
   */
  hostPattern: RegExp | null;
  /** Base paths allowed after the host (Supabase needs `/storage/v1/s3`). */
  allowedPaths: string[];
  /** Ports allowed besides 443 (custom MinIO only). */
  extraPorts: number[];
}

/** Small per-provider facts the drivers need. The full UI data lives in `presets.ts`. */
export const PROVIDER_FACTS: Record<ProviderId, ProviderFacts> = {
  r2: { tier: 'launch', experimental: false, bucketCorsApi: true,
    hostPattern: /^[a-f0-9]{32}(\.(eu|fedramp))?\.r2\.cloudflarestorage\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  aws: { tier: 'launch', experimental: false, bucketCorsApi: true,
    hostPattern: /^s3(\.dualstack)?(\.[a-z]{2}(-[a-z]+)+-\d)?\.amazonaws\.com(\.cn)?$/,
    allowedPaths: [],
    extraPorts: [],
  },
  b2: { tier: 'launch', experimental: false, bucketCorsApi: true,
    hostPattern: /^s3\.[a-z]{2}-[a-z]+-\d{3}\.backblazeb2\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  wasabi: { tier: 'launch', experimental: false, bucketCorsApi: false,
    hostPattern: /^s3(\.[a-z]{2}-[a-z]+-\d)?\.wasabisys\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  spaces: { tier: 'launch', experimental: false, bucketCorsApi: false,
    hostPattern: /^[a-z]{3}\d\.digitaloceanspaces\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  supabase: { tier: 'second', experimental: false, bucketCorsApi: false,
    hostPattern: /^[a-z0-9]{20}\.storage\.supabase\.co$/,
    allowedPaths: ['/storage/v1/s3'],
    extraPorts: [],
  },
  minio: { tier: 'second', experimental: false, bucketCorsApi: false,
    hostPattern: null,
    allowedPaths: [],
    extraPorts: [8443, 9000],
  },
  generic: { tier: 'second', experimental: false, bucketCorsApi: false,
    hostPattern: null,
    allowedPaths: [],
    extraPorts: [],
  },
  hetzner: { tier: 'second', experimental: false, bucketCorsApi: false,
    hostPattern: /^[a-z]{3}\d\.your-objectstorage\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  gcs: { tier: 'experimental', experimental: true, bucketCorsApi: false,
    hostPattern: /^storage\.googleapis\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  oci: { tier: 'experimental', experimental: true, bucketCorsApi: false,
    hostPattern: /^[a-z0-9-]+\.compat\.objectstorage\.[a-z0-9-]+\.oci\.customer-oci\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  linode: { tier: 'experimental', experimental: true, bucketCorsApi: false,
    hostPattern: /^[a-z]{2}-[a-z]+-\d\.linodeobjects\.com$/,
    allowedPaths: [],
    extraPorts: [],
  },
  scaleway: { tier: 'experimental', experimental: true, bucketCorsApi: false,
    hostPattern: /^s3\.[a-z]{2}-[a-z]{3}\.scw\.cloud$/,
    allowedPaths: [],
    extraPorts: [],
  },
  azure: { tier: 'experimental', experimental: true, bucketCorsApi: false,
    hostPattern: /^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/,
    allowedPaths: [],
    extraPorts: [],
  },
};
