import { startInspectorHttpServer } from './app-server.js';

const { url } = await startInspectorHttpServer();
console.log(`JD DB Change Inspector API running at ${url} (read-only query mode)`);
