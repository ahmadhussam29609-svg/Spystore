// Firestore tiruan dalam memori untuk ujian: collection/doc get/set/update/delete, query ringkas,
// batch dan runTransaction. Cukup untuk api/_lib/viu.js, availability.js dan ratelimit.
function memdb() {
  const store = new Map(); // `${col}/${id}` -> data
  let auto = 0;
  const snap = (id, data) => ({ id, exists: data !== undefined, data: () => (data === undefined ? undefined : JSON.parse(JSON.stringify(data))) });
  const docRef = (col, id) => ({
    id,
    async get() { return snap(id, store.get(`${col}/${id}`)); },
    async set(data, opts) { const k = `${col}/${id}`; store.set(k, opts && opts.merge ? { ...(store.get(k) || {}), ...data } : { ...data }); },
    async update(data) { const k = `${col}/${id}`; if (!store.has(k)) throw new Error('not found'); store.set(k, { ...store.get(k), ...data }); },
    async delete() { store.delete(`${col}/${id}`); }
  });
  const collection = col => ({
    doc: id => docRef(col, id || `auto${++auto}`),
    async add(data) { const id = `auto${++auto}`; store.set(`${col}/${id}`, { ...data }); return docRef(col, id); },
    async get() {
      const docs = [...store.entries()].filter(([k]) => k.startsWith(`${col}/`)).map(([k, v]) => { const id = k.slice(col.length + 1); return { ...snap(id, v), ref: docRef(col, id) }; });
      return { docs, size: docs.length, empty: !docs.length, forEach: f => docs.forEach(f) };
    }
  });
  const db = {
    store,
    collection,
    batch() {
      const ops = [];
      return { set(ref, data) { ops.push(() => ref.set(data)); }, delete(ref) { ops.push(() => ref.delete()); }, async commit() { for (const o of ops) await o(); } };
    },
    async runTransaction(fn) {
      const tx = { get: ref => ref.get(), set: (ref, d) => ref.set(d), update: (ref, d) => ref.update(d) };
      return fn(tx);
    }
  };
  return db;
}
module.exports = { memdb };
