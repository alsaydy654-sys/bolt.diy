/**
 * Performance Budget Checker
 * Compares measured metrics from a JSON file against the committed budgets.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TOLERANCE = 0.02; // 2% tolerance for measurement noise

export function loadBudgets(
  budgetPath = resolve(process.cwd(), '.performance-budgets.json'),
) {
  return JSON.parse(readFileSync(budgetPath, 'utf-8'));
}

export function loadMetrics(metricsPath) {
  const parsed = JSON.parse(readFileSync(metricsPath, 'utf-8'));

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Metrics file must contain a JSON object');
  }

  // Versioned artifacts carry provenance; raw metric maps remain supported
  // for existing callers that provide their own verified measurements.
  if ('schemaVersion' in parsed || 'source' in parsed || 'metrics' in parsed) {
    if (
      parsed.schemaVersion !== 1 ||
      parsed.source !== 'lighthouse-ci' ||
      !Number.isInteger(parsed.runCount) ||
      parsed.runCount !== 3 ||
      typeof parsed.generatedAt !== 'string' ||
      !Number.isFinite(Date.parse(parsed.generatedAt)) ||
      !parsed.metrics ||
      typeof parsed.metrics !== 'object' ||
      Array.isArray(parsed.metrics)
    ) {
      throw new Error('Metrics artifact has an unsupported or invalid schema');
    }

    return parsed.metrics;
  }

  return parsed;
}

export function checkBudget(category, name, actual, budget, unit) {
  if (!Number.isFinite(actual) || actual < 0) {
    return {
      passed: false,
      category,
      name,
      actual,
      budget,
      unit,
      message: `❌ ${category}/${name}: metric must be a finite non-negative number`,
    };
  }

  if (!Number.isFinite(budget) || budget <= 0) {
    return {
      passed: false,
      category,
      name,
      actual,
      budget,
      unit,
      message: `❌ ${category}/${name}: budget must be a finite positive number`,
    };
  }

  const tolerance = budget * TOLERANCE;
  const threshold = budget + tolerance;

  if (actual > threshold) {
    return {
      passed: false,
      category,
      name,
      actual,
      budget,
      unit,
      exceeded: actual - budget,
      message: `❌ ${category}/${name}: ${actual}${unit} exceeds budget of ${budget}${unit} (by ${(actual - budget).toFixed(2)}${unit})`,
    };
  }

  if (actual < budget * 0.9) {
    return {
      passed: true,
      category,
      name,
      actual,
      budget,
      unit,
      improvement: budget - actual,
      message: `✅ ${category}/${name}: ${actual}${unit} (budget: ${budget}${unit}) - Consider ratcheting down budget!`,
    };
  }

  return {
    passed: true,
    category,
    name,
    actual,
    budget,
    unit,
    message: `✅ ${category}/${name}: ${actual}${unit} (budget: ${budget}${unit})`,
  };
}

/**
 * @param {Array<{passed: boolean, message: string}>} results
 * @param {Pick<Console, 'log'>} [logger=console]
 */
export function generateReport(results, logger = console) {
  const failures = results.filter((result) => !result.passed);
  const improvements = results.filter((result) => result.passed && result.improvement);

  logger.log('\\n=== Performance Budget Report ===\\n');

  if (failures.length > 0) {
    logger.log('FAILURES:');
    failures.forEach((failure) => logger.log(failure.message));
    logger.log('');
  }

  if (improvements.length > 0) {
    logger.log('IMPROVEMENTS (Consider updating budgets):');
    improvements.forEach((improvement) => logger.log(improvement.message));
    logger.log('');
  }

  logger.log('SUMMARY:');
  logger.log(`Total checks: ${results.length}`);
  logger.log(`Passed: ${results.filter((result) => result.passed).length}`);
  logger.log(`Failed: ${failures.length}`);
  logger.log(`Improvements: ${improvements.length}`);

  return failures.length === 0;
}

/**
 * @param {Record<string, Record<string, number>>} metrics
 * @param {{budgets?: ReturnType<typeof loadBudgets>, logger?: Pick<Console, 'log'>}} options
 */
export function runBudgetCheck(
  metrics,
  { budgets = loadBudgets(), logger = console } = {},
) {
  const results = [];

  if (
    !metrics ||
    typeof metrics !== 'object' ||
    Array.isArray(metrics) ||
    Object.keys(metrics).length === 0
  ) {
    results.push({
      passed: false,
      category: 'metrics',
      name: '*',
      actual: null,
      budget: null,
      unit: '',
      message: '❌ metrics: at least one measured category is required',
    });
    return generateReport(results, logger);
  }

  Object.entries(metrics).forEach(([category, categoryMetrics]) => {
    if (
      !categoryMetrics ||
      typeof categoryMetrics !== 'object' ||
      Array.isArray(categoryMetrics) ||
      Object.keys(categoryMetrics).length === 0
    ) {
      results.push({
        passed: false,
        category,
        name: '*',
        actual: categoryMetrics,
        budget: null,
        unit: '',
        message: `❌ ${category}: metrics must be a non-empty JSON object`,
      });
      return;
    }

    Object.entries(categoryMetrics).forEach(([name, actual]) => {
      const budgetEntry = budgets.budgets?.[category]?.[name];

      if (!budgetEntry) {
        results.push({
          passed: false,
          category,
          name,
          actual,
          budget: null,
          unit: '',
          message: `❌ ${category}/${name}: no matching performance budget found`,
        });
        return;
      }

      results.push(
        checkBudget(category, name, actual, budgetEntry.budget, budgetEntry.unit),
      );
    });
  });

  return generateReport(results, logger);
}

function main(args = process.argv.slice(2)) {
  const [metricsPath, ...extraArgs] = args;

  if (!metricsPath || extraArgs.length > 0) {
    console.error(
      'Usage: node scripts/check-performance-budgets.js <metrics.json>',
    );
    process.exitCode = 2;
    return;
  }

  try {
    const metrics = loadMetrics(resolve(metricsPath));
    const success = runBudgetCheck(metrics);
    process.exitCode = success ? 0 : 1;
  } catch (error) {
    console.error(`Performance budget check failed: ${error.message}`);
    process.exitCode = 2;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
