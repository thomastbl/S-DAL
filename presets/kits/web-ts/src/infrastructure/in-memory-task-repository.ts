// Adaptateur : implémente le port de l'application (ici en mémoire ; demain une base de données).
import type { TaskRepository } from '../application/ports/task-repository.ts';
import type { Task, TaskId } from '../domain/task.ts';

export class InMemoryTaskRepository implements TaskRepository {
  private readonly tasks = new Map<TaskId, Task>();

  constructor(initial: readonly Task[] = []) {
    for (const task of initial) this.tasks.set(task.id, task);
  }

  async findById(id: TaskId): Promise<Task | undefined> {
    return this.tasks.get(id);
  }

  async save(task: Task): Promise<void> {
    this.tasks.set(task.id, task);
  }
}
