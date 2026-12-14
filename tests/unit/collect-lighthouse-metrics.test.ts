import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectLighthouseMetrics, createMetricsArtifact, EXPECTED_RUNS, writeMetricsArtifact } from '../../scripts/collect-lighthouse-metrics.js';
import { loadMetrics } from '../../scripts/check-performance-budgets.js';

function report(lcp: number, cls: number) {
  return {
    audits: {
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: cls },
    },
  };
}

describe('Lighthouse metrics producer', () => {
  it('wraps measurements in a versioned artifact with provenance', () => {
    const artifact = createMetricsArtifact(
      [report(1200, 0.01), report(1500, 0.02), report(1800, 0.03)],
      '2026-12-14T00:00:00.000Z',
    );

    expect(artifact).toEqual({
      schemaVersion: 1,
      source: 'lighthouse-ci',
      generatedAt: '2026-12-14T00:00:00.000Z',
      runCount: 3,
      metrics: {
        'web-vitals': { lcp: 1500, cls: 0.02 },
      },
    });
  });

  it('writes a JSON artifact that the budget checker can consume', () => {
    const directory = mkdtempSync(join(tmpdir(), 'lhci-metrics-'));
    try {
      for (let index = 0; index < 3; index += 1) {
        writeFileSync(
          join(directory, \`lhr-\${index}.json\`),
          JSON.stringify(report(1200 + index * 100, 0.01 + index * 0.01)),
        );
      }

      const outputFile = join(directory, 'performance-metrics.json');
      const artifact = writeMetricsArtifact({ reportsDir: directory, outputFile });
      const parsed = JSON.parse(readFileSync(outputFile, 'utf8'));

      expect(parsed).toEqual(artifact);
      expect(loadMetrics(outputFile)).toEqual({
        'web-vitals': { lcp: 1300, cls: 0.02 },
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('requires the configured number of real Lighthouse reports', () => {
    expect(EXPECTED_RUNS).toBe(3);
    expect(() => collectLighthouseMetrics([report(1200, 0.02)])).toThrow('Expected exactly 3 Lighthouse reports');
  });

  it('emits the median LCP and CLS values with their original units', () => {
    expect(
      collectLighthouseMetrics([
        report(1800, 0.04),
        report(1200, 0.01),
        report(1500, 0.03),
      ]),
    ).toEqual({
      'web-vitals': {
        lcp: 1500,
        cls: 0.03,
      },
    });
  });

  it('rejects reports with missing LCP measurements', () => {
    expect(() =>
      collectLighthouseMetrics([
        report(1200, 0.01),
        { audits: { 'cumulative-layout-shift': { numericValue: 0.02 } } },
        report(1500, 0.03),
      ]),
    ).toThrow('no valid largest-contentful-paint numericValue');
  });

  it('rejects reports with missing CLS measurements', () => {
    expect(() =>
      collectLighthouseMetrics([
        report(1200, 0.01),
        { audits: { 'largest-contentful-paint': { numericValue: 1300 } } },
        report(1500, 0.03),
      ]),
    ).toThrow('no valid cumulative-layout-shift numericValue');
  });

  it('rejects negative and non-finite values rather than fabricating defaults', () => {
    expect(() => collectLighthouseMetrics([report(-1, 0.01), report(1200, 0.02), report(1300, 0.03)])).toThrow('largest-contentful-paint');
    expect(() => collectLighthouseMetrics([report(1000, 0.01), report(Number.NaN, 0.02), report(1300, 0.03)])).toThrow('largest-contentful-paint');
  });
});
