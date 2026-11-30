import type { Task, TaskId } from '../../domain/task.ts';

export interface TaskRepository {
  findById(id: TaskId): Promise<Task | undefined>;
  save(task: Task): Promise<void>;
}
