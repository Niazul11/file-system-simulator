// Keeps the disk in the browser (IndexedDB), so the files are still there after a reload.
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('linux-file-manager', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('disks');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function use<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(database.transaction('disks', mode).objectStore('disks'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export const loadDisk = (): Promise<Uint8Array | undefined> => use('readonly', (store) => store.get('disk')).catch(() => undefined);

export const saveDisk = (bytes: Uint8Array): Promise<boolean> =>
  use('readwrite', (store) => store.put(bytes.slice(), 'disk')).then(
    () => true,
    () => false, // for example in a private window: the page works, but forgets the files
  );
