import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  checkBudget,
  generateReport,
  loadBudgets,
  loadMetrics,
  runBudgetCheck,
} from '../../scripts/check-performance-budgets.js';

describe('Performance Budget Checker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes when actual is below budget', () => {
    const result = checkBudget('core-journeys', 'composer-typeable', 89, 100, 'ms');
    expect(result.passed).toBe(true);
    expect(result.actual).toBe(89);
    expect(result.budget).toBe(100);
    expect(result.improvement).toBe(11);
  });

  it('passes when actual equals budget', () => {
    const result = checkBudget('core-journeys', 'composer-typeable', 100, 100, 'ms');
    expect(result.passed).toBe(true);
    expect(result.improvement).toBeUndefined();
  });

  it('allows the configured 2% tolerance', () => {
    expect(checkBudget('core-journeys', 'composer-typeable', 102, 100, 'ms').passed).toBe(true);
  });

  it('fails when actual exceeds budget by more than 2%', () => {
    const result = checkBudget('core-journeys', 'composer-typeable', 103, 100, 'ms');
    expect(result.passed).toBe(false);
    expect(result.exceeded).toBe(3);
    expect(result.message).toContain('exceeds budget');
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'rejects invalid measured values (%s)',
    (actual) => {
      expect(checkBudget('core-journeys', 'composer-typeable', actual, 100, 'ms').passed).toBe(false);
    },
  );

  it('rejects invalid budgets', () => {
    expect(checkBudget('core-journeys', 'composer-typeable', 10, 0, 'ms').passed).toBe(false);
  });

  it('returns true when all report checks pass', () => {
    const logger = { log: vi.fn() };
    expect(generateReport([{ passed: true, message: 'Passed' }], logger)).toBe(true);
  });

  it('returns false when at least one report check fails', () => {
    const logger = { log: vi.fn() };
    expect(generateReport([{ passed: false, message: 'Failed' }], logger)).toBe(false);
  });

  it('loads the real performance budget configuration', () => {
    const config = loadBudgets();
    expect(config.version).toBe('1.0.0');
    expect(config.budgets['core-journeys']['composer-typeable'].budget).toBe(100);
  });

  it('loads and validates versioned Lighthouse metrics artifacts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'performance-artifact-'));
    try {
      const file = join(dir, 'metrics.json');
      writeFileSync(file, JSON.stringify({
        schemaVersion: 1,
        source: 'lighthouse-ci',
        generatedAt: '2026-12-14T00:00:00.000Z',
        runCount: 3,
        metrics: { 'web-vitals': { lcp: 1800, cls: 0.03 } },
      }));
      expect(loadMetrics(file)).toEqual({ 'web-vitals': { lcp: 1800, cls: 0.03 } });

      writeFileSync(file, JSON.stringify({ schemaVersion: 2, source: 'lighthouse-ci', runCount: 3, metrics: {} }));
      expect(() => loadMetrics(file)).toThrow('unsupported or invalid schema');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects unsupported artifact versions and missing provenance', () => {
    const dir = mkdtempSync(join(tmpdir(), 'performance-artifact-invalid-'));
    try {
      const file = join(dir, 'metrics.json');
      writeFileSync(file, JSON.stringify({
        schemaVersion: 1,
        source: 'lighthouse-ci',
        runCount: 3,
        metrics: { 'web-vitals': { lcp: 1000, cls: 0.01 } },
      }));
      expect(() => loadMetrics(file)).toThrow('unsupported or invalid schema');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('loads metrics from the exact supplied JSON file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'performance-metrics-'));
    try {
      const file = join(dir, 'metrics.json');
      writeFileSync(file, JSON.stringify({ 'core-journeys': { 'composer-typeable': 90 } }));
      expect(loadMetrics(file)).toEqual({ 'core-journeys': { 'composer-typeable': 90 } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a metric has no matching budget', () => {
    const logger = { log: vi.fn() };
    const result = runBudgetCheck(
      { 'unknown-category': { 'unknown-metric': 100 } },
      { budgets: { budgets: {} }, logger },
    );
    expect(result).toBe(false);
  });

  it('fails closed for empty metrics', () => {
    const logger = { log: vi.fn() };
    expect(runBudgetCheck({}, { budgets: loadBudgets(), logger })).toBe(false);
  });

  it('fails closed for categories with no measured metrics', () => {
    const logger = { log: vi.fn() };
    expect(
      runBudgetCheck(
        { 'core-journeys': {} },
        { budgets: loadBudgets(), logger },
      ),
    ).toBe(false);
  });

  it('CLI consumes the supplied metrics file instead of example data', () => {
    const dir = mkdtempSync(join(tmpdir(), 'performance-cli-'));
    try {
      const file = join(dir, 'metrics.json');
      writeFileSync(file, JSON.stringify({ 'unknown-category': { 'unknown-metric': 100 } }));
      const script = resolve(process.cwd(), 'scripts/check-performance-budgets.js');
      const result = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('no matching performance budget found');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('CLI rejects a missing metrics argument without running examples', () => {
    const script = resolve(process.cwd(), 'scripts/check-performance-budgets.js');
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage:');
    expect(result.stdout).not.toContain('Example metrics');
  });

  it('CLI reports malformed JSON as an input error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'performance-cli-invalid-'));
    try {
      const file = join(dir, 'metrics.json');
      writeFileSync(file, '{invalid');
      const script = resolve(process.cwd(), 'scripts/check-performance-budgets.js');
      const result = spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
      expect(result.status).toBe(2);
      expect(result.stderr).toContain('Performance budget check failed');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
