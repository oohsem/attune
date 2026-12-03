import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const datasetDir = path.resolve(rootDir, '../audio-dataset');

function buildDatasetManifest() {
  if (!fs.existsSync(datasetDir)) return {};

  return Object.fromEntries(
    fs.readdirSync(datasetDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(entry => {
        const mp3Dir = path.join(datasetDir, entry.name, 'mp3');
        const files = fs.existsSync(mp3Dir)
          ? fs.readdirSync(mp3Dir).filter(file => file.toLowerCase().endsWith('.mp3')).sort()
          : [];
        return [entry.name, files];
      })
  );
}

function datasetManifestPlugin() {
  return {
    name: 'attune-dataset-manifest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = new URL(req.url, 'http://localhost').pathname;
        if (pathname === '/audio-dataset-manifest.json') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(buildDatasetManifest()));
          return;
        }

        if (!pathname.startsWith('/audio-dataset/')) {
          next();
          return;
        }

        const [scene, folder, filename] = pathname
          .slice('/audio-dataset/'.length)
          .split('/')
          .map(decodeURIComponent);
        const manifest = buildDatasetManifest();
        if (folder !== 'mp3' || !manifest[scene]?.includes(filename)) {
          res.statusCode = 404;
          res.end('Audio file not found');
          return;
        }

        const filePath = path.join(datasetDir, scene, folder, filename);
        const { size } = fs.statSync(filePath);
        const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
        let start = 0;
        let end = size - 1;
        if (range) {
          start = range[1] ? Number(range[1]) : 0;
          end = range[2] ? Number(range[2]) : size - 1;
          if (start >= size || end < start) {
            res.statusCode = 416;
            res.setHeader('Content-Range', `bytes */${size}`);
            res.end();
            return;
          }
          end = Math.min(end, size - 1);
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        }
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', end - start + 1);
        fs.createReadStream(filePath, { start, end }).pipe(res);
      });
    },
    generateBundle() {
      for (const [scene, files] of Object.entries(buildDatasetManifest())) {
        for (const filename of files) {
          this.emitFile({
            type: 'asset',
            fileName: `audio-dataset/${scene}/mp3/${filename}`,
            source: fs.readFileSync(path.join(datasetDir, scene, 'mp3', filename))
          });
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: 'audio-dataset-manifest.json',
        source: JSON.stringify(buildDatasetManifest())
      });
    }
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [datasetManifestPlugin()]
});
