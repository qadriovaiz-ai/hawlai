import { previewSettings } from '../src/lib/previewIsolation.mjs';

if (previewSettings(process.env)?.mode !== 'hosted') {
  console.error('Build blocked. An isolated HawlAI Preview project, test-only environment, and two synthetic user IDs are required.');
  process.exitCode = 1;
}
