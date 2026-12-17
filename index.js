require('./node26-fix'); // must load before any dependency (see file)
const express = require('express');
const app = express();
const path = require('path');
const port = 5010;
const cors = require('cors');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');


const blogRouter = require('./Routers/blog_router');
const imageRouter = require('./Routers/image_router');
const imageRouter2 = require('./Routers/image_v2');
const auth_router = require('./Routers/auth_router');
const job_router = require('./Routers/job_router');
const issue_router = require('./Routers/issue_router');
const notice_router = require('./Routers/notice_router');
const meeting_router = require('./Routers/meeting_router');
const appointment_router = require('./Routers/appointment_router');
const project_router = require('./Routers/project_router');
const subcriber_router = require('./Routers/subcriber_router');
const contact_router = require('./Routers/contact_router');
const task_router = require('./Routers/task_router');
const mail_router = require('./Routers/mail_router');
const accounts_router = require('./Routers/accounts_router');
const gmail_router = require('./Routers/gmail_router');
const attendance_router = require('./Routers/attendance_router');
const bank_router = require('./Routers/bank_router');
const employee_router = require('./Routers/employee_router');
const access_router = require('./Routers/access_router');
const sales_router = require('./Routers/sales_router');
const discord_router = require('./Routers/discord_router');
const whatsapp_router = require('./Routers/whatsapp_router');
const social_router = require('./Routers/social_router');
const push_router = require('./Routers/push_router');
const passkey_router = require('./Routers/passkey_router');
const discord = require('./Modules/discord_module');
const docs_auth = require('./Middleware/docs_auth');

const allowedOrigins = [
  "https://brightfuturesoft.com",
  "https://www.brightfuturesoft.com",
  // Local development only: never trusted on the deployed server.
  ...(process.env.VERCEL || process.env.NODE_ENV === 'production' ? [] : ["http://localhost:5173", "http://localhost:5010"]),
  // Android and iOS app (Capacitor WebView origins)
  "https://localhost",
  "capacitor://localhost",

];

// Same-origin requests (the docs page calling its own server) are always allowed; other origins must be listed.
const corsOptions = (req, callback) => {
  const origin = req.header('Origin');
  const proto = req.get('x-forwarded-proto') || req.protocol;
  const self = `${proto}://${req.get('host')}`;
  const allowed = !origin || origin === self || allowedOrigins.includes(origin);
  callback(allowed ? null : new Error("Not allowed by CORS"), {
    origin: allowed,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "author"]
  });
};
app.set('trust proxy', 1); // Vercel / reverse proxy: rate limits must see the real client IP
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false }));
app.use(cors(corsOptions));

app.options("*", cors(corsOptions));

// Abuse limits. Sign-in/sign-up/password flows are the strictest; public forms and uploads next; the rest is a generous per-IP ceiling.
const limit = (windowMs, max, message) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { success: false, message } });
app.use('/api/v1/auth', limit(15 * 60 * 1000, 30, 'Too many attempts. Try again in 15 minutes.'));
app.use(['/api/v1/contact/add-contact', '/api/v1/subscriber/add-subscriber', '/api/v1/job-post/apply-job', '/api/v1/appointment/book'], (req, res, next) => (req.method === 'POST' ? limit(60 * 60 * 1000, 20, 'Too many submissions. Try again later.')(req, res, next) : next()));
app.use('/api/v1/image/upload-image', limit(60 * 60 * 1000, 30, 'Too many uploads. Try again later.'));
app.use('/api/', limit(60 * 1000, 600, 'Too many requests. Slow down.'));


// Scheduled mail and social posts on Vercel (a normal server uses the timers at the bottom).
if (process.env.VERCEL) {
  app.use(require('./Middleware/run_due').run_due_on_request([
    () => require('./Modules/gmail_module').run_due(),
    () => require('./Modules/social_module').run_due(),
  ]));
}

// Mail with attachments is base64 in JSON: raise the limit for this route only (must come before the global parser).
app.use('/api/v1/mail/gmail', express.json({ limit: '42mb' }));
// Blog posts carry long HTML (and inline base64 images from the editor): the 100kb default rejects them.
app.use('/api/v1/blog', express.json({ limit: '50mb' }));
// Issue reports carry screenshots inside the description.
app.use('/api/v1/issue', express.json({ limit: '4mb' }));
app.use(express.json());

// API reference: login page until signed in, then the docs.
app.get("/", docs_auth.page);
app.post("/docs/login", docs_auth.login);
app.post("/docs/logout", docs_auth.logout);

// API version 1 routes
app.get("/api/v1/", (req, res) => {
      res.send({
            success: true,
            message: 'API is up and running',
            request_time: new Date().getTime()
      });
});

// API routes
app.use('/api/v1/blog', blogRouter);
app.use('/api/v1/image', imageRouter);
app.use('/api/v1/auth', auth_router);
app.use('/api/v1/job-post', job_router);
app.use('/api/v1/issue', issue_router);
app.use('/api/v1/notice', notice_router);
app.use('/api/v1/meeting', meeting_router);
app.use('/api/v1/appointment', appointment_router);
app.use('/api/v1/project', project_router);
app.use('/api/v1/subscriber', subcriber_router);
app.use('/api/v1/contact', contact_router);
app.use('/api/v1/task', task_router);
app.use('/api/v1/mail/gmail', gmail_router);
app.use('/api/v1/mail', mail_router);
app.use('/api/v1/accounts', accounts_router);
app.use('/api/v1/attendance', attendance_router);
app.use('/api/v1/bank', bank_router);
app.use('/api/v1/employees', employee_router);
app.use('/api/v1/access', access_router);
app.use('/api/v1/sales', sales_router);
app.use('/api/v1/discord', discord_router);
app.use('/api/v1/push', push_router);
app.use('/api/v1/passkey', passkey_router);
app.use('/api/v1/whatsapp', whatsapp_router);
app.use('/api/v1/social', social_router);
app.use('/api/v2/image', imageRouter2);


// Error Handling Middleware
app.use((req, res, next) => {
      res.status(404).json({
            success: false,
            message: 'API Not Found',
            errorMessages: [
                  {
                        path: req.originalUrl,
                        message: 'Endpoint Not Found',
                  },
            ],
            request_no: new Date().getTime()
      });
});

app.use((err, req, res, next) => {
      console.error('Global Error Handler: ', err);

      const status = err.status || 500;
      const message = err.message || 'An error occurred';
      const errors = err.errors ? err.errors : [{ message }];

      res.status(status).json({
            success: false,
            message,
            errors,
            request_no: new Date().getTime()
      });
});

// On a normal server, check every minute whether today's Discord report is due. On Vercel the cron route does this instead.
if (!process.env.VERCEL) {
  setInterval(() => { discord.tick(); }, 60 * 1000);
  // Scheduled mail and social posts.
  setInterval(() => { require('./Modules/gmail_module').run_due().catch(e => console.error('Scheduled mail run failed:', e.message)); }, 60 * 1000);
  setInterval(() => { require('./Modules/social_module').run_due().catch(e => console.error('Scheduled post run failed:', e.message)); }, 60 * 1000);
  // Appointment reminder emails (24h and 1h before). On Vercel, call /api/v1/appointment/reminders/run from a scheduler instead.
  setInterval(() => { require('./Modules/appointment_module').run_reminders().catch(e => console.error('Reminder run failed:', e.message)); }, 60 * 1000);
}

app.listen(port, () => {
      console.log(`Server is listening on http://localhost:${port}`);
});
