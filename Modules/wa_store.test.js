const test = require("node:test");
const assert = require("node:assert");
const { messages } = require("./wa_store");

test("memory store keeps one copy, moves status forward only and caps a chat", async () => {
      const key = { jid: "a", id: "1" };
      const add = (status) => messages.updateOne(key, { $setOnInsert: { at: new Date(1) }, $max: { status } }, { upsert: true });
      assert.equal((await add(4)).upsertedCount, 1);
      assert.equal((await add(3)).upsertedCount, 0);
      assert.equal((await messages.findOne(key)).status, 4);
      await messages.updateOne(key, { $push: { reactions: { by: "me", emoji: "👍" } } });
      await messages.updateOne(key, { $pull: { reactions: { by: "me" } } });
      assert.deepEqual((await messages.findOne(key)).reactions, []);
      for (let i = 2; i <= 5002; i++) await messages.updateOne({ jid: "a", id: String(i) }, { $setOnInsert: { at: new Date(i) } }, { upsert: true });
      assert.equal((await messages.find({ jid: "a" }).toArray()).length, 5000);
      assert.equal(await messages.findOne(key), null);
});
