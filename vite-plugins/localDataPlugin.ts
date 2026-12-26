// =========================================================================
// Vite Local Data Middleware Plugin
// - GET  /api/live-plan   : read-only access to plan_maison.json
// - GET  /api/game-config : reads game_config.json (or default config)
// - POST /api/game-config : Zod-validated atomic write of game_config.json
// =========================================================================
import fs from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { createDefaultGameConfig, parseGameConfig } from '../src/contracts/gameConfigSchema.ts';

const MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_PLAN_PATH = path.join('H:', 'Mon Drive', 'IA', 'Plan Maison', 'Données', 'plan_maison.json');
const DEFAULT_GAME_CONFIG_PATH = path.join('D:', 'Antigravity_Hub', 'Maison_3D_FPS', 'Données', 'game_config.json');

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Corps de requête trop volumineux (max 1 Mo).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      reject(err);
    });
  });
}

async function handleLivePlan(res: ServerResponse): Promise<void> {
  const planPath = process.env['MAISON_PLAN_PATH'] ?? DEFAULT_PLAN_PATH;
  try {
    const raw = await fs.readFile(planPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    sendJson(res, 200, parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Plan introuvable ou inaccessible.';
    sendJson(res, 404, { ok: false, error: message });
  }
}

async function handleGetGameConfig(res: ServerResponse): Promise<void> {
  const configPath = process.env['MAISON_GAME_CONFIG_PATH'] ?? DEFAULT_GAME_CONFIG_PATH;
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const config = parseGameConfig(parsed);
    sendJson(res, 200, config);
  } catch {
    sendJson(res, 200, createDefaultGameConfig());
  }
}

async function handlePostGameConfig(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const configPath = process.env['MAISON_GAME_CONFIG_PATH'] ?? DEFAULT_GAME_CONFIG_PATH;
  let bodyText = '';
  try {
    bodyText = await readRequestBody(req, MAX_BODY_BYTES);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur de lecture du corps.';
    sendJson(res, 413, { ok: false, error: message });
    return;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(bodyText);
  } catch {
    sendJson(res, 400, { ok: false, error: 'JSON invalide.' });
    return;
  }

  let validated;
  try {
    validated = parseGameConfig(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Configuration invalide.';
    sendJson(res, 400, { ok: false, error: message });
    return;
  }

  const nextConfig = {
    ...validated,
    updatedAt: new Date().toISOString(),
  };

  try {
    await fs.mkdir(path.dirname(configPath), { recursive: true });
    const tmpPath = `${configPath}.tmp`;
    await fs.writeFile(tmpPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
    await fs.rename(tmpPath, configPath);
    sendJson(res, 200, { ok: true, config: nextConfig });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erreur d\'écriture de game_config.json.';
    sendJson(res, 500, { ok: false, error: message });
  }
}

export function localDataPlugin(): Plugin {
  return {
    name: 'maison-3d-fps-local-data',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const reqUrl = (req.url ?? '').split('?')[0];
        if (reqUrl === '/api/live-plan' && req.method === 'GET') {
          void handleLivePlan(res);
          return;
        }
        if (reqUrl === '/api/game-config' && req.method === 'GET') {
          void handleGetGameConfig(res);
          return;
        }
        if (reqUrl === '/api/game-config' && req.method === 'POST') {
          void handlePostGameConfig(req, res);
          return;
        }
        next();
      });
    },
  };
}
