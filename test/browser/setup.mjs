import { staticServer } from '../../scripts/preview-static.mjs';
export default async function setup() {
  const server = staticServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(4328, '127.0.0.1', resolve); });
  return async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
}
