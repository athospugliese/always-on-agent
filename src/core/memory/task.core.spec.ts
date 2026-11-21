import { describe, expect, it } from 'vitest';
import { activeTaskBlock, isTaskPath, parseActiveTask } from './task.core';

describe('parseActiveTask', () => {
  it('reads the status from the frontmatter and the last entry of the progress section', () => {
    const content = ['---', 'status: em andamento', '---', '# Deploy', '## Progresso', '- li o log', '- achei o erro', '## Notas', '- outra coisa'].join('\n');
    expect(parseActiveTask('tasks/deploy.md', content)).toEqual({
      path: 'tasks/deploy.md',
      status: 'em andamento',
      lastProgress: 'achei o erro',
    });
  });

  it('tolerates a task without frontmatter or progress', () => {
    expect(parseActiveTask('tasks/x.md', 'só texto')).toEqual({ path: 'tasks/x.md', status: null, lastProgress: null });
  });
});

describe('activeTaskBlock', () => {
  it('lists each task with its state and says when a file is gone', () => {
    const block = activeTaskBlock([{ path: 'tasks/a.md', status: 'aberta', lastProgress: 'passo 1' }], ['tasks/b.md']);
    expect(block).toContain('### Tarefa ativa');
    expect(block).toContain('- tasks/a.md: status aberta; último progresso: passo 1');
    expect(block).toContain('- tasks/b.md: o arquivo não existe mais');
  });

  it('adds nothing when the event resumes no task', () => {
    expect(activeTaskBlock([], [])).toBeNull();
  });
});

describe('isTaskPath', () => {
  it('accepts only flat markdown files under tasks/', () => {
    expect(isTaskPath('tasks/deploy.md')).toBe(true);
    expect(isTaskPath('tasks/a/b.md')).toBe(false);
    expect(isTaskPath('notes/a.md')).toBe(false);
  });
});
