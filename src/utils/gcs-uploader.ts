/**
 * GCS アップロードラッパー。uniform bucket level access 前提。
 * GCS upload wrapper assuming uniform bucket level access.
 * Pembungkus upload GCS dengan asumsi uniform bucket level access.
 */

export interface GcsUploaderConfig {
  bucketName: string;
  uploadFn?: (bucket: string, path: string, data: Buffer, contentType: string) => Promise<string>;
}

export interface UploadResult {
  gcsUri: string;
  bytesWritten: number;
}

export class GcsUploader {
  private readonly bucketName: string;
  private readonly uploadFn: (
    bucket: string,
    path: string,
    data: Buffer,
    contentType: string,
  ) => Promise<string>;

  constructor(config: GcsUploaderConfig) {
    this.bucketName = config.bucketName;
    this.uploadFn = config.uploadFn ?? defaultUploadFn;
  }

  async upload(path: string, data: Buffer, contentType: string): Promise<UploadResult> {
    if (!path || path.includes("..")) {
      throw new GcsUploaderError("Invalid path: path traversal detected");
    }
    const gcsUri = await this.uploadFn(this.bucketName, path, data, contentType);
    return { gcsUri, bytesWritten: data.byteLength };
  }
}

async function defaultUploadFn(
  bucket: string,
  path: string,
  _data: Buffer,
  _contentType: string,
): Promise<string> {
  return `gs://${bucket}/${path}`;
}

export class GcsUploaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GcsUploaderError";
  }
}
