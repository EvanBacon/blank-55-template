// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');
const url = require('url');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

const REQUEST_LOG_DIR = path.join(__dirname, '.expo', 'requests');

function captureResponse(req, res, { type, platform, entry, params, ext }) {
  const originalWrite = res.write;
  const originalEnd = res.end;
  const chunks = [];

  res.write = function (chunk, ...args) {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return originalWrite.apply(res, [chunk, ...args]);
  };

  res.end = function (chunk, ...args) {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const body = Buffer.concat(chunks);

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${timestamp}_${platform}_${type}_${entry}`;
    const filePath = path.join(REQUEST_LOG_DIR, filename);

    fs.mkdirSync(REQUEST_LOG_DIR, { recursive: true });

    fs.writeFile(filePath + ext, body, (err) => {
      if (err) console.error('[request-logger] Failed to write response:', err.message);
    });

    const meta = {
      url: req.url,
      method: req.method,
      type,
      platform,
      entry,
      params,
      requestHeaders: req.headers,
      responseHeaders: res.getHeaders(),
      statusCode: res.statusCode,
      timestamp: new Date().toISOString(),
      responseSize: body.length,
    };
    fs.writeFile(filePath + '.meta.json', JSON.stringify(meta, null, 2), (err) => {
      if (err) console.error('[request-logger] Failed to write metadata:', err.message);
    });

    console.log(`[request-logger] ${platform} ${type} ${req.method} ${entry} -> ${filename}${ext} (${(body.length / 1024).toFixed(1)} KB)`);

    return originalEnd.apply(res, [chunk, ...args]);
  };
}

// Intercept manifest requests before Expo's dev server handles them
const existingMiddleware = config.server?.middleware;
config.server = {
  ...config.server,
  middleware: (app) => {
    app.use((req, res, next) => {
      const reqUrl = req.url || '';
      const isManifest =
        req.headers?.['expo-platform'] ||
        reqUrl.startsWith('/_expo/manifest');

      if (isManifest) {
        const parsed = url.parse(reqUrl, true);
        const platform = parsed.query.platform || req.headers?.['expo-platform'] || 'unknown';
        const entry = (parsed.pathname || '/').replace(/^\//, '').replace(/\//g, '_') || 'root';

        captureResponse(req, res, {
          type: 'manifest',
          platform,
          entry,
          params: parsed.query,
          ext: '.json',
        });
      }

      next();
    });

    if (existingMiddleware) {
      existingMiddleware(app);
    }
  },

  enhanceMiddleware: (middleware, metroServer) => {
    return (req, res, next) => {
      const reqUrl = req.url || '';
      const isBundle = reqUrl.match(/\.bundle(\?|$)/);
      const isSourceMap = reqUrl.match(/\.map(\?|$)/);

      if (isBundle || isSourceMap) {
        const parsed = url.parse(reqUrl, true);
        const params = parsed.query;
        const platform = params.platform || req.headers?.['expo-platform'] || 'unknown';
        const isBytecode = params['transform.bytecode'] === '1';
        const type = isBundle
          ? isBytecode ? 'bytecode' : 'bundle'
          : 'sourcemap';
        const entry = (parsed.pathname || 'index').replace(/^\//, '').replace(/\.bundle$/, '').replace(/\//g, '_');
        const ext = isBundle
          ? isBytecode ? '.hbc' : '.js'
          : '.map';

        captureResponse(req, res, { type, platform, entry, params, ext });
      }

      middleware(req, res, next);
    };
  },
};

module.exports = config;
