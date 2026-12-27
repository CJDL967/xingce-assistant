const name = `xingce-assistant:sync:${new URL("./", import.meta.url).pathname}`;
let database;

function connection() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("state");
      request.result.createObjectStore("deleted-attempts");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
  return database;
}

async function transact(name, mode, operation) {
  const db = await connection();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(name, mode);
    const result = operation(transaction.objectStore(name));
    transaction.oncomplete = () => resolve(result?.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export const syncState = key => transact("state", "readonly", store => store.get(key));
export const saveSyncState = (key, value) => transact("state", "readwrite", store => store.put(value, key));

export async function bindSyncAccount(account) {
  let matched = false;
  await transact("state", "readwrite", store => {
    const request = store.get("account");
    request.onsuccess = () => {
      const previous = request.result;
      matched = !previous || previous.id === account.id && previous.project === account.project;
      if (!previous) store.add(account, "account");
    };
  });
  return matched;
}

export const deletedAttempts = () => transact("deleted-attempts", "readonly", store => store.getAllKeys());

export async function matchingDeletedAttempts(ids) {
  const db = await connection();
  const store = db.transaction("deleted-attempts").objectStore("deleted-attempts");
  const matches = await Promise.all(ids.map(id => new Promise((resolve, reject) => {
    const request = store.getKey(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  })));
  return new Set(matches.filter(id => id !== undefined));
}

export function markDeletedAttempts(ids) {
  if (!ids.length) return Promise.resolve();
  return transact("deleted-attempts", "readwrite", store => {
    for (const id of ids) store.put(true, id);
  });
}
