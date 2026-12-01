import { describe, expect, it } from 'vitest';
import {
  resolveProjectVisualIdentity,
  validateProjectVisualIdentity,
  type ProjectVisualIdentity,
} from '~/lib/design-identity/identity';

const makeIdentity = (overrides: Partial<ProjectVisualIdentity> = {}): ProjectVisualIdentity => ({
  schemaVersion: '1.0',
  projectId: 'project-alpha',
  identity: {
    name: 'Fieldwork',
    palette: {
      primary: '#234567',
      secondary: '#345678',
      accent: '#E9A83B',
      background: '#101820',
      surface: '#1B2838',
      text: '#FFFFFF',
      semantic: { success: '#16803C' },
    },
    typography: { display: 'display-font', body: 'body-font', scale: { body: '1rem' } },
    imagery: { direction: 'documentary agricultural photography', avoid: ['generic stock imagery'] },
    iconography: 'simple outlined icons',
    visualTone: ['practical', 'trustworthy'],
  },
  source: 'agent-proposal',
  approval: 'proposed',
  version: 1,
  ...overrides,
});

describe('project visual identity contract', () => {
  it('accepts a complete project-scoped identity', () => {
    expect(validateProjectVisualIdentity(makeIdentity())).toEqual({ valid: true, errors: [] });
  });

  it('rejects non-object payloads and malformed palette values', () => {
    expect(validateProjectVisualIdentity(null).valid).toBe(false);
    const invalid = makeIdentity({
      identity: {
        ...makeIdentity().identity,
        palette: { ...makeIdentity().identity.palette, primary: 'gold' },
      },
    });
    const result = validateProjectVisualIdentity(invalid);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.errors).toContain('identity.palette.primary must be a 3- or 6-digit hex color.');
  });

  it('rejects empty visual tone, invalid version and invalid source', () => {
    const invalid = makeIdentity({
      version: 0,
      source: 'unknown' as ProjectVisualIdentity['source'],
      identity: { ...makeIdentity().identity, visualTone: [] },
    });
    const result = validateProjectVisualIdentity(invalid);
    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.errors).toContain('version must be a positive safe integer.');
      expect(result.errors).toContain('source is invalid.');
      expect(result.errors).toContain('identity.visualTone must contain at least one non-empty string.');
    }
  });

  it('prefers explicit user identity over approved project identity and agent proposal', () => {
    const user = makeIdentity({ projectId: 'project-alpha', source: 'user', approval: 'approved' });
    const approved = makeIdentity({ name: 'Approved existing identity', approval: 'approved' });
    const proposal = makeIdentity({ name: 'New proposal' });
    expect(resolveProjectVisualIdentity({ userProvided: user, existingApproved: approved, agentProposal: proposal })).toBe(user);
  });

  it('reuses an approved identity when no explicit user identity is provided', () => {
    const approved = makeIdentity({ approval: 'approved', name: 'Approved identity' });
    expect(resolveProjectVisualIdentity({ existingApproved: approved })?.name).toBe('Approved identity');
  });

  it('uses the agent proposal only when no user or approved identity exists', () => {
    const proposal = makeIdentity({ name: 'Suggested identity' });
    expect(resolveProjectVisualIdentity({ agentProposal: proposal })).toBe(proposal);
    expect(resolveProjectVisualIdentity({})).toBeNull();
  });

  it('refuses to apply an invalid selected identity', () => {
    const invalid = makeIdentity({ version: -1 });
    expect(() => resolveProjectVisualIdentity({ userProvided: invalid })).toThrow(/Cannot apply invalid visual identity/);
  });
});
