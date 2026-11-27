#!/usr/bin/env node
// Serveur MCP minimal (stdio, JSON-RPC 2.0, sans dépendance) : expose la mémoire froide et la carte du dépôt
// comme serveur de recherche dédié, utilisable par l'agent et par les sous-agents en lecture seule.
// Déclaré dans .mcp.json sous le nom « contexte ».
import { createInterface } from 'node:readline';
import { repoMap, symbol, kbSearch } from './ctx.mjs';

const TOOLS = [
  {
    name: 'repo_map',
    description: 'Carte du dépôt classée par pertinence (PageRank personnalisé sur le graphe de symboles). À utiliser avant de lire des fichiers.',
    inputSchema: { type: 'object', properties: { mention: { type: 'array', items: { type: 'string' }, description: 'Symboles ou chemins dont parle la tâche' }, budget: { type: 'number', description: 'Taille maximale en caractères' } } },
    run: (a) => repoMap({ mention: a.mention ?? [], budget: a.budget }),
  },
  {
    name: 'symbol',
    description: 'Extraction ciblée : définition d\'un symbole (fichier, lignes, corps) et fichiers qui l\'utilisent, sans lire le fichier entier.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    run: (a) => symbol(String(a.name)),
  },
  {
    name: 'kb_search',
    description: 'Recherche classée dans la mémoire froide du projet (faits, ADR, domaine, specs, traces). Ne charge jamais la base entière.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
    run: (a) => kbSearch(String(a.query), a.limit ?? 8),
  },
];
const MAX_CHARS = 24_000;
const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (id === undefined) return; // notification : aucune réponse attendue
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'contexte', version: '1.0.0' } } });
  } else if (method === 'ping') {
    send({ id, result: {} });
  } else if (method === 'tools/list') {
    send({ id, result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
  } else if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params?.name);
    if (!tool) { send({ id, error: { code: -32602, message: `Outil inconnu : ${params?.name}` } }); return; }
    try {
      const text = String(tool.run(params.arguments ?? {}));
      send({ id, result: { content: [{ type: 'text', text: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n… (tronqué)` : text }] } });
    } catch (e) {
      send({ id, result: { content: [{ type: 'text', text: `Erreur : ${e.message}` }], isError: true } });
    }
  } else {
    send({ id, error: { code: -32601, message: `Méthode non gérée : ${method}` } });
  }
});
