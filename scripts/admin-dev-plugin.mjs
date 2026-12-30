import '../server/env.mjs';
import { adminMiddleware } from '../server/admin/middleware.mjs';
export function adminBackend() {
  const middleware = adminMiddleware();
  const configure = server => { server.middlewares.use(middleware); };
  return { name: 'terra-admin', configureServer: configure, configurePreviewServer: configure };
}
