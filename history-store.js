// Keep queue entries in the same transaction as the history they describe.
export function openHistory(name, storeName, upgrade = () => {}) {
  let connection;
  return () => connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion === 0) db.createObjectStore(storeName, { keyPath: "id" });
      db.createObjectStore("sync-queue", { keyPath: "id" });
      upgrade(db);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
    request.onblocked = () => window.dispatchEvent(new Event("xingce:history-upgrade-blocked"));
    request.onerror = () => reject(request.error);
  }).catch(error => {
    connection = undefined;
    throw error;
  });
}

export function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function addHistoryRecord(store, entry, queue, onAdded) {
  const request = store.add(entry);
  request.onsuccess = () => {
    if (queue) queue.put({ id: entry.id });
    onAdded();
  };
  request.onerror = event => {
    if (request.error.name === "ConstraintError") event.preventDefault();
  };
}

export async function acknowledgeHistory(connection, entries) {
  if (!entries.length) return;
  const db = await connection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("sync-queue", "readwrite");
    const queue = transaction.objectStore("sync-queue");
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
    for (const { id, body } of entries) {
      const request = queue.get(id);
      request.onsuccess = () => {
        const pending = request.result;
        // A local deletion may have superseded an upload while it was in flight.
        if (pending && Boolean(pending.removed) === (body === null)) queue.delete(id);
      };
    }
  });
}
