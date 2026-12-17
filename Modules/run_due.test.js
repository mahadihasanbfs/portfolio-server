const test = require('node:test');
const assert = require('node:assert');
const { run_due_on_request } = require('../Middleware/run_due');

test('runs due jobs on a request, once a minute, and survives a failing job', async () => {
      let runs = 0, passed = 0, pending;
      const handler = run_due_on_request([async () => { throw new Error('boom'); }, async () => { runs++; }], (p) => { pending = p; });
      handler({}, {}, () => passed++);
      handler({}, {}, () => passed++);
      await pending;
      assert.equal(runs, 1);
      assert.equal(passed, 2);
});
