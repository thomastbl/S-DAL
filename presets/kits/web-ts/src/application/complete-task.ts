// Cas d'usage : orchestre le domaine à travers les ports.
import { completeTask, isTaskError, type Task, type TaskError, type TaskId } from '../domain/task.ts';
import type { TaskRepository } from './ports/task-repository.ts';

export async function completeTaskUseCase(repository: TaskRepository, id: TaskId): Promise<Task | TaskError> {
  const task = await repository.findById(id);
  if (!task) return { kind: 'not-found', id };
  const result = completeTask(task);
  if (!isTaskError(result)) await repository.save(result);
  return result;
}
