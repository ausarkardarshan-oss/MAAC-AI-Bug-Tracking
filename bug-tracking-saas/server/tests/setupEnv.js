// Runs before every test file: isolate tests from the development database and from real integrations.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/maac_bugtracker_test';
process.env.LAB_WORKER_MODE = 'off'; // tests drive the engine directly; never fork a worker
process.env.GEMINI_API_KEY = process.env.TEST_GEMINI_API_KEY || '';
process.env.EMAIL_USER = '';
process.env.EMAIL_PASSWORD = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASSWORD = '';
process.env.LOG_LEVEL = 'error';
