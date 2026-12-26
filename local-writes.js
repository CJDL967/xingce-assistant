const pending = new Set();

export function trackLocalWrite(write) {
  pending.add(write);
  const finished = () => pending.delete(write);
  write.then(() => {
    finished();
    globalThis.dispatchEvent?.(new Event("xingce:local-write"));
  }, finished);
  return write;
}

export async function finishLocalWrites() {
  while (pending.size) {
    const results = await Promise.allSettled(pending);
    if (results.some(result => result.status === "rejected")) return false;
  }
  return true;
}
