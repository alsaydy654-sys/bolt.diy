import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectVisualIdentity } from '~/lib/design-identity/identity';

const { openDatabase } = vi.hoisted(() => ({ openDatabase: vi.fn() }));

vi.mock('./db', () => ({ openDatabase }));

import {
  deleteProjectVisualIdentity,
  getProjectVisualIdentity,
  setProjectVisualIdentity,
} from './projectVisualIdentity';

const validIdentity: ProjectVisualIdentity = {
  schemaVersion: '1.0',
  projectId: 'project-a',
  identity: {
    palette: {
      primary: '#123456',
      secondary: '#234567',
      accent: '#E9A83B',
      background: '#101820',
      surface: '#1B2838',
      text: '#FFFFFF',
    },
    typography: { display: 'display', body: 'body' },
    imagery: { direction: 'editorial product photography' },
    iconography: 'outlined',
    visualTone: ['clear', 'confident'],
  },
  source: 'agent-proposal',
  approval: 'proposed',
  version: 1,
};

describe('project visual identity persistence guards', () => {
  beforeEach(() => openDatabase.mockReset());

  it('rejects blank project keys before opening storage', async () => {
    await expect(getProjectVisualIdentity(' ')).rejects.toThrow('projectId is required.');
    await expect(deleteProjectVisualIdentity('')).rejects.toThrow('projectId is required.');
    expect(openDatabase).not.toHaveBeenCalled();
  });

  it('rejects invalid identities before opening storage', async () => {
    const invalid = {
      ...validIdentity,
      identity: { ...validIdentity.identity, palette: { ...validIdentity.identity.palette, primary: 'blue' } },
    } as ProjectVisualIdentity;

    await expect(setProjectVisualIdentity(invalid)).rejects.toThrow(/Cannot store invalid project identity/);
    expect(openDatabase).not.toHaveBeenCalled();
  });
});
