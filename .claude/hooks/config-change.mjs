#!/usr/bin/env node
// ConfigChange(project_settings|skills) — un changement des réglages du projet ou d'une skill en cours de session
// n'est pas appliqué à la session qui tourne (altération de la configuration, skill modifiée après approbation).
// Il prend effet à la session suivante, après relecture humaine et « node checks/run.mjs --relock ».
import { readInput, trace, unlocked } from './lib.mjs';

const input = readInput();
if (unlocked()) process.exit(0);
trace(input.session_id, { ev: 'garde', tool: 'ConfigChange', target: String(input.file_path ?? input.source ?? ''), decision: 'deny', reason: 'réglages ou skill modifiés pendant la session : non appliqués' });
process.stdout.write(JSON.stringify({ decision: 'block', reason: 'Les réglages du projet et les skills ne changent pas en cours de session.' }));
process.exit(0);
