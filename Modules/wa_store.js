// WhatsApp chats and messages are held in memory only: nothing is written to the database or disk,
// and everything is gone when the server restarts. Offers just the few collection calls the module uses.
const { ObjectId } = require("mongodb");

const PER_CHAT = 5000; // older messages drop off so memory stays bounded

const plain = (v) => (v instanceof Date ? v.getTime() : v instanceof ObjectId ? String(v) : v);
const test = (value, want) => {
      if (want && typeof want === "object" && !(want instanceof Date) && !(want instanceof ObjectId)) {
            if ("$in" in want) return want.$in.map(plain).includes(plain(value));
            if ("$exists" in want) return (value !== undefined) === want.$exists;
            if ("$ne" in want) return plain(value) !== plain(want.$ne);
            if ("$regex" in want) return new RegExp(want.$regex).test(value || "");
      }
      return plain(value) === plain(want);
};
const matches = (doc, query) => Object.entries(query).every(([k, v]) => (k === "$or" ? v.some((q) => matches(doc, q)) : test(doc[k], v)));

const apply = (doc, update) => {
      Object.assign(doc, update.$set);
      for (const [k, v] of Object.entries(update.$max || {})) if (doc[k] === undefined || plain(v) > plain(doc[k])) doc[k] = v;
      for (const [k, v] of Object.entries(update.$inc || {})) doc[k] = (doc[k] || 0) + v;
      for (const [k, v] of Object.entries(update.$pull || {})) doc[k] = (doc[k] || []).filter((item) => !matches(item, v));
      for (const [k, v] of Object.entries(update.$push || {})) doc[k] = [...(doc[k] || []), v];
      for (const [k, v] of Object.entries(update.$addToSet || {})) if (!(doc[k] || []).includes(v)) doc[k] = [...(doc[k] || []), v];
};

// key: the field documents are bucketed by. A query naming it looks only in that bucket, so a long
// history stays fast. With a cap, the oldest documents of a bucket drop off.
const collection = (key, cap) => {
      const buckets = new Map();
      const pool = (query) => (typeof query[key] === "string" ? buckets.get(query[key]) || [] : [...buckets.values()].flat());
      const first = (query) => pool(query).find((d) => matches(d, query));
      return {
            findOne: async (query) => { const d = first(query); return d ? { ...d } : null; },
            find: (query = {}) => {
                  let list = pool(query).filter((d) => matches(d, query));
                  const cursor = {
                        sort: (order) => {
                              const [field, dir] = Object.entries(order)[0];
                              list = [...list].sort((a, b) => (plain(a[field] ?? 0) - plain(b[field] ?? 0)) * dir);
                              return cursor;
                        },
                        limit: (n) => { list = list.slice(0, n); return cursor; },
                        toArray: async () => list.map((d) => ({ ...d })),
                  };
                  return cursor;
            },
            updateOne: async (query, update, { upsert } = {}) => {
                  let doc = first(query);
                  if (doc) { apply(doc, update); return { matchedCount: 1, upsertedCount: 0 }; }
                  if (!upsert) return { matchedCount: 0, upsertedCount: 0 };
                  doc = { _id: new ObjectId(), ...Object.fromEntries(Object.entries(query).filter(([, v]) => typeof v !== "object")), ...update.$setOnInsert };
                  apply(doc, update);
                  const bucket = buckets.get(doc[key]) || [];
                  bucket.push(doc);
                  if (cap && bucket.length > cap) bucket.splice(bucket.indexOf(bucket.reduce((a, b) => (plain(b.at) < plain(a.at) ? b : a))), 1);
                  buckets.set(doc[key], bucket);
                  return { matchedCount: 0, upsertedCount: 1 };
            },
            clear: () => buckets.clear(),
      };
};

module.exports = { chats: collection("_id"), messages: collection("jid", PER_CHAT) };
