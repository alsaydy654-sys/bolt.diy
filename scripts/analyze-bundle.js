/**
 * Bundle Size Analyzer
 * Uses Vite's production manifest.
 * Never reports an unverified category as measured.
 */

import {
  existsSync,
  readFileSync,
} from 'node:fs';
import {
  join,
  resolve,
  sep,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const BUILD_DIR = join(process.cwd(), 'build', 'client');
const MANIFEST_FILE = join(process.cwd(), 'build', 'analysis', 'manifest.json');
const BUDGETS_FILE = join(process.cwd(), '.performance-budgets.json');

const REQUIRED_BUDGETS = [
  'main-bundle',
  'vendor-bundle',
  'webcontainer-api',
];

const JS_PATTERN = /\.m?js$/i;

export function getFileSize(filePath) {
  const content = readFileSync(filePath);
  return {
    raw: content.length,
    gzipped: gzipSync(content).length,
  };
}

export function formatSize(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

function isJavaScriptFile(file) {
  return typeof file === 'string' && JS_PATTERN.test(file);
}

function getManifestFilePath(buildDir, file) {
  const root = resolve(buildDir);
  const target = resolve(root, file);

  if (!target.startsWith(`${root}${sep}`)) {
    throw new Error(`Manifest file escapes build directory: ${file}`);
  }

  return target;
}

function getEntryIdentity(key, entry) {
  return [
    key,
    entry.src,
    entry.name,
    entry.file,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function classifyManifestEntry(key, entry) {
  // Only the manifest entry point is measured.
  // Vendor and WebContainer require verified chunk-level evidence.
  if (entry.isEntry === true) {
    return 'main-bundle';
  }

  return null;
}

export function analyzeManifest(manifest, buildDir) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error('Invalid Vite manifest: expected an object');
  }

  const entries = Object.entries(manifest).filter(
    ([, entry]) =>
      entry &&
      typeof entry === 'object' &&
      isJavaScriptFile(entry.file),
  );

  if (entries.length === 0) {
    throw new Error('Manifest contains no JavaScript bundle entries');
  }

  const mainEntries = entries.filter(([, entry]) => entry.isEntry === true);

  const measurements = Object.fromEntries(
    REQUIRED_BUDGETS.map((name) => [name, null]),
  );

  const unmatchedBundles = [];
  const assignedFiles = new Map();

  for (const [key, entry] of entries) {
    const category = classifyManifestEntry(key, entry);

    if (!category) {
      unmatchedBundles.push(entry.file);
      continue;
    }

    if (category === 'main-bundle' && mainEntries.length !== 1) {
      unmatchedBundles.push(entry.file);
      continue;
    }

    const previousCategory = assignedFiles.get(entry.file);

    if (previousCategory) {
      throw new Error(
        `Bundle assigned more than once: ${entry.file} (${previousCategory}, ${category})`,
      );
    }

    const filePath = getManifestFilePath(buildDir, entry.file);

    if (!existsSync(filePath)) {
      throw new Error(`Manifest references missing bundle: ${entry.file}`);
    }

    const size = getFileSize(filePath);

    assignedFiles.set(entry.file, category);

    if (!measurements[category]) {
      measurements[category] = {
        bundle: entry.file,
        ...size,
      };
    } else {
      // Multiple chunks in one category are aggregated without duplication.
      measurements[category].raw += size.raw;
      measurements[category].gzipped += size.gzipped;
      measurements[category].bundle += `, ${entry.file}`;
    }
  }

  return {
    measurements,
    unmatchedBundles: [...new Set(unmatchedBundles)],
    manifestJavaScriptFiles: entries.map(([, entry]) => entry.file),
  };
}

/**
 * Classify output chunks using the module IDs recorded by the bundler.
 * Chunks are classified by primary contents. WebContainer-containing chunks
 * are also charged to the WebContainer budget, including shared chunks.
 */
export function analyzeBundleMetadata(metadata, buildDir) {
  if (
    !metadata ||
    metadata.version !== 1 ||
    !Array.isArray(metadata.chunks) ||
    metadata.chunks.length === 0
  ) {
    throw new Error('Invalid bundle metadata: expected version 1 with chunks');
  }

  const measurements = Object.fromEntries(
    REQUIRED_BUDGETS.map((name) => [name, null]),
  );
  const assignedFiles = new Map();
  const manifestJavaScriptFiles = [];
  const webcontainerModuleIds = new Set();

  for (const chunk of metadata.chunks) {
    if (!chunk || !isJavaScriptFile(chunk.fileName)) {
      continue;
    }

    if (!Array.isArray(chunk.modules)) {
      throw new Error(`Bundle has invalid module metadata: ${chunk.fileName}`);
    }

    const filePath = getManifestFilePath(buildDir, chunk.fileName);

    if (!existsSync(filePath)) {
      throw new Error(`Bundle metadata references missing file: ${chunk.fileName}`);
    }

    const previousCategories = assignedFiles.get(chunk.fileName);

    if (previousCategories) {
      throw new Error(`Bundle appears more than once: ${chunk.fileName}`);
    }

    const rawModuleIds = [
      ...chunk.modules,
      ...(chunk.facadeModuleId ? [chunk.facadeModuleId] : []),
    ];

    if (
      rawModuleIds.length === 0 ||
      rawModuleIds.some((id) => typeof id !== 'string' || id.trim() === '')
    ) {
      throw new Error(`Bundle has invalid or missing module identity: ${chunk.fileName}`);
    }

    const moduleIds = rawModuleIds.map((id) =>
      id.split(String.fromCharCode(92)).join('/'),
    );

    for (const id of moduleIds) {
      if (id.toLowerCase().includes('webcontainer')) {
        webcontainerModuleIds.add(id);
      }
    }

    const containsWebContainer = moduleIds.some(
      (id) =>
        id.includes('/node_modules/') &&
        id.toLowerCase().includes('/@webcontainer/api/'),
    );
    const containsOnlyDependencies = moduleIds.every((id) =>
      id.includes('/node_modules/'),
    );

    // Classify by primary contents. Shared WebContainer chunks are charged
    // to both relevant budgets so neither app nor WebContainer code is hidden.
    const primaryCategory = containsOnlyDependencies
      ? 'vendor-bundle'
      : 'main-bundle';
    const categories = containsWebContainer
      ? [primaryCategory, 'webcontainer-api']
      : [primaryCategory];

    const size = getFileSize(filePath);
    assignedFiles.set(chunk.fileName, categories);
    manifestJavaScriptFiles.push(chunk.fileName);

    for (const category of categories) {
      if (!measurements[category]) {
        measurements[category] = {
          bundle: chunk.fileName,
          ...size,
          totalRaw: size.raw,
          totalGzipped: size.gzipped,
          chunkCount: 1,
        };
      } else {
        const measurement = measurements[category];
        measurement.totalRaw += size.raw;
        measurement.totalGzipped += size.gzipped;
        measurement.chunkCount += 1;

        // Budgets apply to the largest emitted chunk in each category.
        // Aggregate category size remains visible as a diagnostic.
        if (size.gzipped > measurement.gzipped) {
          measurement.bundle = chunk.fileName;
          measurement.raw = size.raw;
          measurement.gzipped = size.gzipped;
        }
      }
    }
  }

  if (manifestJavaScriptFiles.length === 0) {
    throw new Error('Bundle metadata contains no JavaScript chunks');
  }

  return {
    measurements,
    unmatchedBundles: [],
    manifestJavaScriptFiles,
    classifiedChunkCount: assignedFiles.size,
    webcontainerModuleIds: [...webcontainerModuleIds].slice(0, 20),
  };
}

export function checkAgainstBudgets(analysis, budgets) {
  const bundleBudgets = budgets?.budgets?.['bundle-size'];

  if (!bundleBudgets || typeof bundleBudgets !== 'object') {
    throw new Error('Missing bundle-size budget configuration');
  }

  const results = REQUIRED_BUDGETS.map((name) => {
    const budgetEntry = bundleBudgets[name];
    const measurement = analysis.measurements[name];

    if (
      !budgetEntry ||
      typeof budgetEntry.budget !== 'number' ||
      !Number.isFinite(budgetEntry.budget) ||
      budgetEntry.budget <= 0
    ) {
      throw new Error(`Invalid or missing budget: ${name}`);
    }

    if (!measurement) {
      return {
        budgetName: name,
        status: 'NOT MEASURED',
        measured: false,
        withinBudget: false,
        size: null,
        budget: budgetEntry.budget,
        unit: budgetEntry.unit,
      };
    }

    // The budget is a per-emitted-chunk ceiling. Aggregate category bytes
    // are diagnostic only; lazy-loaded chunks must not be treated as one
    // initial-download bundle without an entry-graph analysis.
    const sizeKB = measurement.gzipped / 1024;

    return {
      budgetName: name,
      status: sizeKB <= budgetEntry.budget ? 'PASS' : 'FAIL',
      measured: true,
      withinBudget: sizeKB <= budgetEntry.budget,
      bundle: measurement.bundle,
      size: sizeKB,
      budget: budgetEntry.budget,
      unit: budgetEntry.unit,
      difference: sizeKB - budgetEntry.budget,
    };
  });

  const failures = results.filter(
    (result) => !result.measured || !result.withinBudget,
  );

  return {
    results,
    failures,
    success:
      failures.length === 0 &&
      analysis.unmatchedBundles.length === 0,
  };
}

export function generateReport({
  buildDir = BUILD_DIR,
  manifestFile = join(process.cwd(), 'build', 'analysis', 'manifest.json'),
  metadataFile = join(process.cwd(), 'build', 'analysis', 'bundle-analysis.json'),
  budgetsFile = BUDGETS_FILE,
  logger = console,
} = {}) {
  logger.log('\n=== Manifest-Based Bundle Analysis ===\n');

  try {
    if (!existsSync(manifestFile)) {
      throw new Error(`Vite manifest not found: ${manifestFile}`);
    }

    if (!existsSync(metadataFile)) {
      throw new Error(`Bundle metadata not found: ${metadataFile}`);
    }

    if (!existsSync(budgetsFile)) {
      throw new Error(`Performance budgets file not found: ${budgetsFile}`);
    }

    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    const metadata = JSON.parse(readFileSync(metadataFile, 'utf8'));
    const budgets = JSON.parse(readFileSync(budgetsFile, 'utf8'));
    const manifestFiles = new Set(
      Object.values(manifest)
        .filter((entry) => entry && isJavaScriptFile(entry.file))
        .map((entry) => entry.file),
    );

    const metadataFiles = new Set(
      (metadata.chunks ?? [])
        .filter((chunk) => chunk && isJavaScriptFile(chunk.fileName))
        .map((chunk) => chunk.fileName),
    );

    for (const file of metadataFiles) {
      if (!manifestFiles.has(file)) {
        throw new Error('Bundle metadata is not represented in Vite manifest: ' + file);
      }
    }

    for (const file of manifestFiles) {
      if (!metadataFiles.has(file)) {
        throw new Error('Vite manifest JavaScript file has no bundle metadata: ' + file);
      }
    }

    const analysis = analyzeBundleMetadata(metadata, buildDir);
    const compliance = checkAgainstBudgets(analysis, budgets);

    logger.log('=== Required Budget Measurements ===');

    for (const result of compliance.results) {
      if (!result.measured) {
        logger.error(`NOT MEASURED: ${result.budgetName}`);
        continue;
      }

      const status = result.withinBudget ? 'PASS' : 'FAIL';

      logger.log(
        `${status}: largest ${result.budgetName} chunk: ${formatSize(result.size * 1024)} / ${result.budget} KB`,
      );

      const measurement = analysis.measurements[result.budgetName];
      logger.log(
        `  Category total: ${formatSize(measurement.totalGzipped ?? measurement.gzipped)} across ${measurement.chunkCount ?? 1} chunk(s)`,
      );

      if (!result.withinBudget) {
        logger.error(
          `Exceeded by ${formatSize(result.difference * 1024)}`,
        );
      }
    }

    if (analysis.unmatchedBundles.length > 0) {
      logger.error('\n=== Unclassified JavaScript Bundles ===');

      for (const file of analysis.unmatchedBundles) {
        logger.error(`NOT CLASSIFIED: ${file}`);
      }
    }

    logger.log(
      `\nManifest JavaScript files: ${analysis.manifestJavaScriptFiles.length}`,
    );

    logger.log(
      `Unclassified files: ${analysis.unmatchedBundles.length}`,
    );

    if (!analysis.measurements['webcontainer-api']) {
      logger.error('WebContainer module ID diagnostics:', analysis.webcontainerModuleIds);
    }

    if (compliance.success) {
      logger.log('\nAll required bundle budgets were measured and passed.');
    } else {
      logger.error(
        '\nBundle analysis failed: measurements are incomplete or exceeded budgets.',
      );
    }

    return {
      ...compliance,
      unmatchedBundles: analysis.unmatchedBundles,
      manifestJavaScriptFiles: analysis.manifestJavaScriptFiles,
    };
  } catch (error) {
    logger.error('Error analyzing bundles:', error.message);

    return {
      success: false,
      error: error.message,
      results: [],
      failures: [],
      unmatchedBundles: [],
      manifestJavaScriptFiles: [],
    };
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const report = generateReport();

  if (!report.success) {
    process.exitCode = 1;
  }
}
