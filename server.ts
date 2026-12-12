import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiApp } from './server/app.js';
import { handleSeoHtml } from './server/seoHtml.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const assetStaticOpts = {
      maxAge: '365d',
      immutable: true,
    };
    app.use('/assets', express.static(path.join(distPath, 'assets'), assetStaticOpts));
    app.use('/public/assets', express.static(path.join(distPath, 'assets'), assetStaticOpts));
    app.use('/src/assets', express.static(path.join(distPath, 'assets'), assetStaticOpts));
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(`${path.sep}index.html`) || filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
          } else if (
            /\.(js|css|webp|avif|png|jpe?g|gif|svg|woff2?)$/i.test(filePath)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/admin')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      }
      const indexHtmlPath = path.join(distPath, 'index.html');
      const lowerPath = req.path.toLowerCase();
      // Private/app SPA routes get the plain shell; anything else reaching
      // here is unknown and must be a real 404, not a soft-404 shell.
      const appRoutePrefixes = [
        '/search', '/wishlist', '/cart', '/checkout', '/order-confirmation',
        '/login', '/register', '/reset-password', '/otp', '/account',
        '/wholesale', '/reseller', '/admin',
      ];
      const isAppRoute = appRoutePrefixes.some(
        (prefix) => lowerPath === prefix || lowerPath.startsWith(`${prefix}/`)
      );
      if (!isAppRoute) {
        void handleSeoHtml(req, res, () => res.sendFile(indexHtmlPath));
        return;
      }
      res.sendFile(indexHtmlPath);
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`NikZorah server running on http://0.0.0.0:${PORT}`);
  });
  httpServer.requestTimeout = 15 * 60 * 1000;
  httpServer.headersTimeout = 120 * 1000;
}

startServer();
