/**
 * Build a CI metrics artifact from raw Lighthouse CI reports.
 * Only metrics actually measured by Lighthouse are emitted.
 */

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXPECTED_RUNS = 3;
export const REPORTS_DIR = resolve(process.cwd(), '.lighthouseci');
export const OUTPUT_FILE = join(REPORTS_DIR, 'performance-metrics.json');

function median(values) {
  if (!Array.isArray(values) || values.length === 0 || values.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('Expected a non-empty list of finite, non-negative measurements');
  }

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

export function collectLighthouseMetrics(reports) {
  if (!Array.isArray(reports) || reports.length !== EXPECTED_RUNS) {
    throw new Error(`Expected exactly ${EXPECTED_RUNS} Lighthouse reports; received ${Array.isArray(reports) ? reports.length : 'invalid input'}`);
  }

  const measurements = reports.map((report, index) => {
    const audits = report?.audits;
    const lcp = audits?.['largest-contentful-paint']?.numericValue;
    const cls = audits?.['cumulative-layout-shift']?.numericValue;

    if (!Number.isFinite(lcp) || lcp < 0) {
      throw new Error(`Lighthouse report ${index + 1} has no valid largest-contentful-paint numericValue`);
    }

    if (!Number.isFinite(cls) || cls < 0) {
      throw new Error(`Lighthouse report ${index + 1} has no valid cumulative-layout-shift numericValue`);
    }

    return { lcp, cls };
  });

  return {
    'web-vitals': {
      lcp: median(measurements.map((measurement) => measurement.lcp)),
      cls: median(measurements.map((measurement) => measurement.cls)),
    },
  };
}

export function readLighthouseReports(reportsDir = REPORTS_DIR) {
  const reportFiles = readdirSync(reportsDir)
    .filter((file) => /^lhr-.*\.json$/i.test(file))
    .sort();

  if (reportFiles.length !== EXPECTED_RUNS) {
    throw new Error(`Expected exactly ${EXPECTED_RUNS} raw Lighthouse reports in ${reportsDir}; found ${reportFiles.length}`);
  }

  return reportFiles.map((file) => {
    const path = join(reportsDir, file);

    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new Error(`Unable to read Lighthouse report ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

export function createMetricsArtifact(reports, generatedAt = new Date().toISOString()) {
  return {
    schemaVersion: 1,
    source: 'lighthouse-ci',
    generatedAt,
    runCount: EXPECTED_RUNS,
    metrics: collectLighthouseMetrics(reports),
  };
}

export function writeMetricsArtifact({
  reportsDir = REPORTS_DIR,
  outputFile = OUTPUT_FILE,
} = {}) {
  const artifact = createMetricsArtifact(readLighthouseReports(reportsDir));
  writeFileSync(outputFile, `${JSON.stringify(artifact, null, 2)}\n`, 'utf8');
  return artifact;
}

function main() {
  try {
    const metrics = writeMetricsArtifact();
    console.log('Measured Lighthouse metrics (median of three runs):');
    console.log(JSON.stringify(metrics, null, 2));
  } catch (error) {
    console.error(`Unable to produce measured performance metrics: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
