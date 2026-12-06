import { createHmac, randomUUID } from "node:crypto";
import {
  blobStore,
  ownerOf,
  resultPath,
} from "@academic-analyzer/backend-common/blob-analysis";
import { PDF_PREFIX } from "@academic-analyzer/backend-common/pdf-cleanup";

export function mockBlobStore() {
  const original = { ...blobStore };
  const objects = new Map<string, Uint8Array>();
  blobStore.head = (async (key: string) => ({
    uploadedAt: new Date(),
    size: objects.get(key)?.byteLength,
    contentType: "application/pdf",
  })) as typeof blobStore.head;
  blobStore.get = (async (key: string) =>
    objects.has(key)
      ? { statusCode: 200, stream: new Blob([objects.get(key)!]).stream() }
      : null) as typeof blobStore.get;
  blobStore.put = (async (key: string, value: string) => {
    objects.set(key, Buffer.from(value));
    return {};
  }) as typeof blobStore.put;
  blobStore.del = async (key) => {
    objects.delete(key);
  };
  return {
    objects,
    restore() {
      Object.assign(blobStore, original);
    },
    document(token: string, name = "work.pdf") {
      const owner = ownerOf(token),
        runId = randomUUID(),
        analysisId = randomUUID();
      const ref = {
        owner,
        runId,
        analysisId,
        pathname: `${PDF_PREFIX}${owner}/${runId}/${analysisId}.pdf`,
        name,
        size: 8,
      };
      objects.set(ref.pathname, Buffer.from("test-pdf"));
      const data = Buffer.from(JSON.stringify(ref)).toString("base64url");
      const ticket = `${data}.${createHmac("sha256", process.env.SESSION_SECRET!).update(data).digest("base64url")}`;
      return { ref, ticket, resultKey: resultPath(ref) };
    },
  };
}
