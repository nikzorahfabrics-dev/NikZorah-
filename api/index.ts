import { config as loadDotenv } from 'dotenv';
import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../server/app.js';

try {
  if (!process.env.VERCEL) {
    loadDotenv();
  }
} catch {
  // Environment variables are injected directly by hosting runtime
}

export const config = {
  api: {
    bodyParser: false,
  },
};

type RequestHandler = (req: IncomingMessage, res: ServerResponse) => unknown;

let cachedApp: RequestHandler | null = null;

function getApiHandler(): RequestHandler {
  if (!cachedApp) {
    cachedApp = createApiApp() as unknown as RequestHandler;
  }
  return cachedApp;
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const appHandler = getApiHandler();
    return appHandler(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server initialization failure.';
    console.error('[Vercel API Handler Error]', err instanceof Error ? err.stack || err.message : err);
    if (!res.headersSent && !res.writableEnded) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          success: false,
          ok: false,
          message,
          errorCode: 'FUNCTION_INIT_ERROR',
          error: {
            code: 'FUNCTION_INIT_ERROR',
            details: message,
          },
        })
      );
    }
    return undefined;
  }
}
