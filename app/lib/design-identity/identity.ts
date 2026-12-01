/**
 * Project-scoped visual identity contract primitives.
 *
 * This module validates identity artifacts and resolves precedence only.
 * It intentionally does not persist identities or generate branding.
 */

export type IdentitySource = 'user' | 'existing-project' | 'agent-proposal';
export type IdentityApproval = 'proposed' | 'approved';

export interface ProjectVisualIdentity {
  schemaVersion: '1.0';
  projectId: string;
  identity: {
    name?: string;
    palette: {
      primary: string;
      secondary: string;
      accent: string;
      background: string;
      surface: string;
      text: string;
      semantic?: Record<string, string>;
    };
    typography: {
      display: string;
      body: string;
      scale?: Record<string, string>;
    };
    imagery: {
      direction: string;
      avoid?: string[];
    };
    iconography: string;
    visualTone: string[];
  };
  source: IdentitySource;
  approval: IdentityApproval;
  version: number;
}

export type IdentityValidationResult =
  | { valid: true; errors: [] }
  | { valid: false; errors: string[] };

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const SOURCES: IdentitySource[] = ['user', 'existing-project', 'agent-proposal'];
const APPROVALS: IdentityApproval[] = ['proposed', 'approved'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Validate an untrusted identity payload before storing or applying it. */
export function validateProjectVisualIdentity(value: unknown): IdentityValidationResult {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { valid: false, errors: ['Identity artifact must be an object.'] };
  }

  if (value.schemaVersion !== '1.0') errors.push('schemaVersion must be "1.0".');
  if (!nonEmptyString(value.projectId)) errors.push('projectId must be a non-empty string.');
  if (!SOURCES.includes(value.source as IdentitySource)) errors.push('source is invalid.');
  if (!APPROVALS.includes(value.approval as IdentityApproval)) errors.push('approval is invalid.');
  if (!Number.isSafeInteger(value.version) || (value.version as number) < 1) {
    errors.push('version must be a positive safe integer.');
  }

  const identity = value.identity;
  if (!isRecord(identity)) {
    errors.push('identity must be an object.');
  } else {
    if (identity.name !== undefined && !nonEmptyString(identity.name)) {
      errors.push('identity.name must be a non-empty string when provided.');
    }

    const palette = identity.palette;
    if (!isRecord(palette)) {
      errors.push('identity.palette must be an object.');
    } else {
      for (const key of ['primary', 'secondary', 'accent', 'background', 'surface', 'text']) {
        const color = palette[key];
        if (typeof color !== 'string' || !HEX_COLOR.test(color)) {
          errors.push(`identity.palette.${key} must be a 3- or 6-digit hex color.`);
        }
      }
      if (palette.semantic !== undefined) {
        if (!isRecord(palette.semantic) || Object.values(palette.semantic).some((v) => typeof v !== 'string' || !HEX_COLOR.test(v))) {
          errors.push('identity.palette.semantic must contain only hex colors.');
        }
      }
    }

    const typography = identity.typography;
    if (!isRecord(typography) || !nonEmptyString(typography.display) || !nonEmptyString(typography.body)) {
      errors.push('identity.typography must define non-empty display and body font tokens.');
    } else if (typography.scale !== undefined && (!isRecord(typography.scale) || Object.values(typography.scale).some((v) => !nonEmptyString(v)))) {
      errors.push('identity.typography.scale must contain non-empty string values.');
    }

    const imagery = identity.imagery;
    if (!isRecord(imagery) || !nonEmptyString(imagery.direction)) {
      errors.push('identity.imagery.direction must be a non-empty string.');
    } else if (imagery.avoid !== undefined && (!Array.isArray(imagery.avoid) || imagery.avoid.some((v) => !nonEmptyString(v)))) {
      errors.push('identity.imagery.avoid must be an array of non-empty strings.');
    }

    if (!nonEmptyString(identity.iconography)) errors.push('identity.iconography must be a non-empty string.');
    if (!Array.isArray(identity.visualTone) || identity.visualTone.length === 0 || identity.visualTone.some((v) => !nonEmptyString(v))) {
      errors.push('identity.visualTone must contain at least one non-empty string.');
    }
  }

  return errors.length === 0 ? { valid: true, errors: [] } : { valid: false, errors };
}

export interface IdentityCandidates {
  /** Explicitly supplied or requested identity for this operation. */
  userProvided?: ProjectVisualIdentity;
  /** Previously approved identity belonging to the same project only. */
  existingApproved?: ProjectVisualIdentity;
  /** Newly generated proposal for the current project. */
  agentProposal?: ProjectVisualIdentity;
}

/**
 * Resolve identity precedence. Callers must fetch existingApproved using the
 * current project's authorization scope; this function cannot enforce storage isolation.
 */
export function resolveProjectVisualIdentity(candidates: IdentityCandidates): ProjectVisualIdentity | null {
  const selected = candidates.userProvided ?? candidates.existingApproved ?? candidates.agentProposal ?? null;
  if (!selected) return null;

  const validation = validateProjectVisualIdentity(selected);
  if (!validation.valid) {
    throw new Error(`Cannot apply invalid visual identity: ${validation.errors.join(' ')}`);
  }

  return selected;
}
