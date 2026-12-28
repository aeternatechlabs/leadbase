import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Cloudflare R2 through the S3 SDK (MASTER-PLAN §2, §5). Buckets are private; the CRM reads
// files only through the API, after a permission check.

export type ObjectStore = {
  readonly bucket: string;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  latest(prefix: string): Promise<{ key: string; size: number; modifiedAt: Date } | null>;
  /**
   * A presigned GET URL valid for `seconds` (recording playback, §20 Phase 5; notice clips for
   * Vobiz). Null for the in-memory store, which has no URLs; callers then stream through the API.
   */
  presign(key: string, seconds: number, download?: string): Promise<string | null>;
};

export type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

export function createR2Store(cfg: R2Config): ObjectStore {
  const s3 = new S3Client({
    region: "auto",
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
  });
  return {
    bucket: cfg.bucket,
    async put(key, body, mime) {
      await s3.send(
        new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: body, ContentType: mime }),
      );
    },
    async get(key) {
      const res = await s3.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
      if (!res.Body) throw new Error("Empty object");
      return Buffer.from(await res.Body.transformToByteArray());
    },
    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
    },
    async exists(key) {
      try {
        await s3.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
        return true;
      } catch {
        return false;
      }
    },
    async latest(prefix) {
      const response = await s3.send(
        new ListObjectsV2Command({ Bucket: cfg.bucket, Prefix: prefix, MaxKeys: 1000 }),
      );
      const objects = (response.Contents ?? [])
        .filter((object) => object.Key && object.LastModified)
        .sort((a, b) => (b.LastModified?.getTime() ?? 0) - (a.LastModified?.getTime() ?? 0));
      const latest = objects[0];
      return latest?.Key && latest.LastModified
        ? { key: latest.Key, size: latest.Size ?? 0, modifiedAt: latest.LastModified }
        : null;
    },
    presign(key, seconds, download) {
      return getSignedUrl(
        s3,
        new GetObjectCommand({
          Bucket: cfg.bucket,
          Key: key,
          ...(download ? { ResponseContentDisposition: `attachment; filename="${download}"` } : {}),
        }),
        { expiresIn: seconds },
      );
    },
  };
}

/** In-memory store, for tests and for running without R2 keys in development. */
export function createMemoryStore(
  bucket = "memory",
): ObjectStore & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  const modified = new Map<string, Date>();
  return {
    bucket,
    objects,
    put(key, body) {
      objects.set(key, body);
      modified.set(key, new Date());
      return Promise.resolve();
    },
    get(key) {
      const v = objects.get(key);
      return v ? Promise.resolve(v) : Promise.reject(new Error("Not found"));
    },
    remove(key) {
      objects.delete(key);
      modified.delete(key);
      return Promise.resolve();
    },
    exists(key) {
      return Promise.resolve(objects.has(key));
    },
    latest(prefix) {
      const rows = [...objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({
          key,
          size: value.length,
          modifiedAt: modified.get(key) ?? new Date(0),
        }))
        .sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());
      return Promise.resolve(rows[0] ?? null);
    },
    presign() {
      return Promise.resolve(null);
    },
  };
}
