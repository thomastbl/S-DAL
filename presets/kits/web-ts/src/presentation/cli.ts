// Présentation : traduit une entrée utilisateur en appel de cas d'usage, et le résultat en texte.
import { completeTaskUseCase } from '../application/complete-task.ts';
import type { TaskRepository } from '../application/ports/task-repository.ts';
import { isTaskError, type TaskId } from '../domain/task.ts';

export async function runCli(repository: TaskRepository, args: readonly string[]): Promise<string> {
  const [rawId] = args;
  if (!rawId) return 'Usage : complete <id>';
  const result = await completeTaskUseCase(repository, rawId as TaskId);
  if (!isTaskError(result)) return `Tâche « ${result.title} » terminée.`;
  return result.kind === 'not-found' ? `Aucune tâche ${result.id}.` : `La tâche ${result.id} est déjà terminée.`;
}
