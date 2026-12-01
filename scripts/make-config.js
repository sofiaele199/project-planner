// Runs on Vercel at deploy time: writes config.js from the Supabase environment variables
// that Vercel's Supabase integration adds, falling back to values already in config.js.
const fs = require('fs');
const path = require('path');

const env = process.env;
const file = path.join(__dirname, '..', 'config.js');
const existing = {};
try {
  new Function('window', fs.readFileSync(file, 'utf8'))(existing);
} catch (e) {}
const current = existing.PLANNER_CONFIG || {};
const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || current.supabaseUrl || '';
const key = env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || current.supabaseAnonKey || '';
const vapidPublicKey = env.VAPID_PUBLIC_KEY || current.vapidPublicKey || '';

if (!url || !key) {
  console.log('No Supabase variables found; keeping config.js as is.');
  process.exit(0);
}
const out = `// Written at deploy time by scripts/make-config.js\nwindow.PLANNER_CONFIG = ${JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key, vapidPublicKey }, null, 2)};\n`;
fs.writeFileSync(file, out);
console.log('config.js written for', url);
