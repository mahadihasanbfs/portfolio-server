const test = require('node:test');
const assert = require('node:assert');
require('dotenv').config();
const { site_of } = require('./passkey_module');

test('only our own sites may use passkeys', () => {
      const live = { VERCEL: '1' };
      assert.deepEqual(site_of('https://www.brightfuturesoft.com', live), { origin: 'https://www.brightfuturesoft.com', rpID: 'brightfuturesoft.com' });
      assert.equal(site_of('https://evil.example', live), null);
      assert.equal(site_of('http://localhost:5173', live), null);
      assert.equal(site_of('http://localhost:5173', {}).rpID, 'localhost');
});
