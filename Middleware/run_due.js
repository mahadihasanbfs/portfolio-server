// Vercel has no always-on timer, so incoming requests send whatever scheduled mail and posts are due.
// At most one check a minute per server instance. Each item is claimed atomically, so it is sent only once.
const { waitUntil } = require('@vercel/functions');

const EVERY = 60 * 1000;

const run_due_on_request = (jobs, keep_alive = waitUntil) => {
      let last = 0;
      return (req, res, next) => {
            if (Date.now() - last >= EVERY) {
                  last = Date.now();
                  // Not awaited: the visitor gets their response at once while the sending finishes.
                  keep_alive(Promise.all(jobs.map((job) => job().catch((e) => console.error('Scheduled run failed:', e.message)))));
            }
            next();
      };
};

module.exports = { run_due_on_request };
