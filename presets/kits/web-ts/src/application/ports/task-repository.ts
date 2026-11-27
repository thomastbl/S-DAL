// Port : ce dont l'application a besoin, sans dire comment c'est fait.
import type { Task, TaskId } from '../../domain/task.ts';

export interface TaskRepository {
  findById(id: TaskId): Promise<Task | undefined>;
  save(task: Task): Promise<void>;
}
