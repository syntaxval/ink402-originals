/**
 * Photos that the visitor sells. They stay in this browser, because the demo doesn't publish pictures
 * from strangers.
 */
export interface OwnPhoto {
  slug: string;
  width: number;
  height: number;
  master: Blob;
  preview: Blob;
}

const STORE = "photos";
let opened: Promise<IDBDatabase> | undefined;

const finished = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function openPhotos(): Promise<IDBDatabase> {
  if (!opened) {
    const request = indexedDB.open("ink402-originals", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "slug" });
    opened = finished(request);
    opened.catch(() => {
      opened = undefined;
    });
  }
  return opened;
}

const photos = async (mode: IDBTransactionMode) =>
  (await openPhotos()).transaction(STORE, mode).objectStore(STORE);

export async function savePhoto(photo: OwnPhoto): Promise<void> {
  await finished((await photos("readwrite")).put(photo));
}

export async function findPhoto(slug: string): Promise<OwnPhoto | undefined> {
  return finished((await photos("readonly")).get(slug));
}

export async function listPhotos(): Promise<OwnPhoto[]> {
  return finished((await photos("readonly")).getAll());
}
