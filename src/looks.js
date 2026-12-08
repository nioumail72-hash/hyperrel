// Looks enregistrés sur l'appareil (IndexedDB) : photo finale en pleine qualité + miniature.
const DB = 'hyperrel', STORE = 'looks';
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); res(out?.result); };
    t.onerror = () => { db.close(); rej(t.error); };
  });
};
export async function saveLook(look) { await tx('readwrite', (s) => s.put(look)); }
export async function deleteLook(id) { await tx('readwrite', (s) => s.delete(id)); }
export async function listLooks() {
  try { return ((await tx('readonly', (s) => s.getAll())) || []).sort((a, b) => b.ts - a.ts).slice(0, 24); }
  catch { return []; }
}
