// Runs on Vercel at deploy time: writes config.js from the Supabase environment variables
// that Vercel's Supabase integration adds. If they aren't set, config.js is left as it is.
const fs = require('fs');
const path = require('path');

const env = process.env;
const url = env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '';
const key = env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';
const vapidPublicKey = env.VAPID_PUBLIC_KEY || '';

if (!url || !key) {
  console.log('No Supabase variables found; keeping config.js as is.');
  process.exit(0);
}
const out = `// Written at deploy time by scripts/make-config.js\nwindow.PLANNER_CONFIG = ${JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key, vapidPublicKey }, null, 2)};\n`;
fs.writeFileSync(path.join(__dirname, '..', 'config.js'), out);
console.log('config.js written for', url);
