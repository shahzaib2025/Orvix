import { Application } from 'express';
import { getAsset, assetKeys } from './embedded-assets.generated';

export function serveEmbedded(app: Application) {
  console.log(`[Embedded] Serving ${assetKeys.length} embedded assets`);

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api')) return;
    const filePath = req.path === '/' ? 'index.html' : req.path.slice(1);
    const asset = getAsset(filePath);
    if (asset) {
      res.type(asset.mime);
      res.send(asset.data);
    } else {
      const fallback = getAsset('index.html');
      if (fallback) {
        res.type(fallback.mime);
        res.send(fallback.data);
      }
    }
  });
}
