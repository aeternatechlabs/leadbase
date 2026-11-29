import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

// Cloudflare R2 through the S3 SDK (MASTER-PLAN §2, §5). Buckets are private; the CRM reads
// files only through the API, after a permission check.

export type ObjectStore = {
  readonly bucket: string;
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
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
  };
}

/** In-memory store, for tests and for running without R2 keys in development. */
export function createMemoryStore(
  bucket = "memory",
): ObjectStore & { objects: Map<string, Buffer> } {
  const objects = new Map<string, Buffer>();
  return {
    bucket,
    objects,
    put(key, body) {
      objects.set(key, body);
      return Promise.resolve();
    },
    get(key) {
      const v = objects.get(key);
      return v ? Promise.resolve(v) : Promise.reject(new Error("Not found"));
    },
    remove(key) {
      objects.delete(key);
      return Promise.resolve();
    },
  };
}
