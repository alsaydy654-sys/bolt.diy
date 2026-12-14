import { describe, expect, it } from 'vitest';
import { collectLighthouseMetrics, EXPECTED_RUNS } from '../../scripts/collect-lighthouse-metrics.js';

function report(lcp, cls) {
  return {
    audits: {
      'largest-contentful-paint': { numericValue: lcp },
      'cumulative-layout-shift': { numericValue: cls },
    },
  };
}

describe('Lighthouse metrics producer', () => {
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
