import { describe, expect, it } from 'vitest';
import type { Task, TaskId } from '../domain/task.ts';
import { InMemoryTaskRepository } from '../infrastructure/in-memory-task-repository.ts';
import { completeTaskUseCase } from './complete-task.ts';

const id = (value: string) => value as TaskId;

describe('completeTaskUseCase', () => {
  it('marque une tâche ouverte comme terminée et la sauvegarde', async () => {
    const repository = new InMemoryTaskRepository([{ id: id('t1'), title: 'Écrire la spec', done: false }]);
    const result = await completeTaskUseCase(repository, id('t1'));
    expect(result).toEqual({ id: 't1', title: 'Écrire la spec', done: true });
    expect((await repository.findById(id('t1')))?.done).toBe(true);
  });

  it('refuse de terminer une tâche déjà terminée', async () => {
    const done: Task = { id: id('t2'), title: 'Déjà faite', done: true };
    const result = await completeTaskUseCase(new InMemoryTaskRepository([done]), id('t2'));
    expect(result).toEqual({ kind: 'already-done', id: 't2' });
  });

  it('signale une tâche introuvable', async () => {
    const result = await completeTaskUseCase(new InMemoryTaskRepository([]), id('absente'));
    expect(result).toEqual({ kind: 'not-found', id: 'absente' });
  });
});
