/**
 * ZIP Upload Validation & Analysis Service
 *
 * Security-first processing of uploaded project ZIP files.
 * - Validates file type/size
 * - Prevents ZIP bombs
 * - Prevents path traversal
 * - Extracts into an isolated temp directory
 * - Analyses project structure safely
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { AppError } = require('../utils/response');
const logger = require('../utils/logger');

const MAX_ZIP_SIZE_BYTES = 50 * 1024 * 1024; // 50MB upload limit
const MAX_UNZIPPED_SIZE = 200 * 1024 * 1024; // 200MB extracted limit (ZIP bomb guard)
const MAX_FILE_COUNT = 2000; // Maximum files in archive
const MAX_COMPRESSION_RATIO = 100; // per-entry uncompressed:compressed
const ALLOWED_MIME_TYPES = ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'];

/**
 * Validate the uploaded ZIP file meta-data before extraction.
 */
const validateZipFile = (file) => {
  if (!file) throw new AppError('No ZIP file uploaded', 400, 'MISSING_FILE');
  if (file.size > MAX_ZIP_SIZE_BYTES) {
    throw new AppError(
      `File size ${(file.size / 1024 / 1024).toFixed(1)} MB exceeds the 50 MB limit`,
      400,
      'FILE_TOO_LARGE'
    );
  }

  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ext !== '.zip') {
    throw new AppError('Only .zip files are accepted', 400, 'INVALID_FILE_TYPE');
  }

  // Basic magic-bytes check for ZIP (PK header)
  const fd = fs.openSync(file.path, 'r');
  const magic = Buffer.alloc(4);
  fs.readSync(fd, magic, 0, 4, 0);
  fs.closeSync(fd);

  if (magic[0] !== 0x50 || magic[1] !== 0x4b) {
    throw new AppError('File does not appear to be a valid ZIP archive', 400, 'INVALID_FILE_FORMAT');
  }
};

/**
 * Extract ZIP safely into a fresh temp directory.
 * Uses the yauzl library for streaming extraction.
 * Returns the extraction directory path.
 */
const extractZip = async (zipFilePath, orgId) => {
  let yauzl;
  try {
    yauzl = require('yauzl');
  } catch {
    throw new AppError(
      'ZIP extraction library (yauzl) is not installed. Run: npm install yauzl in the server directory.',
      500,
      'DEPENDENCY_MISSING'
    );
  }

  const tempBase = path.join(os.tmpdir(), 'maac-testing');
  if (!fs.existsSync(tempBase)) fs.mkdirSync(tempBase, { recursive: true });

  const sessionId = crypto.randomBytes(16).toString('hex');
  const extractDir = path.join(tempBase, `${orgId}_${sessionId}`);
  fs.mkdirSync(extractDir, { recursive: true });

  return new Promise((resolve, reject) => {
    let totalSize = 0;
    let fileCount = 0;
    let skipped = 0;
    let rejected = false;

    yauzl.open(zipFilePath, { lazyEntries: true, validateEntrySizes: true }, (err, zipfile) => {
      if (err) {
        fs.rmSync(extractDir, { recursive: true, force: true });
        return reject(new AppError('Failed to open ZIP file: ' + err.message, 400, 'ZIP_OPEN_FAILED'));
      }

      zipfile.readEntry();

      zipfile.on('entry', (entry) => {
        fileCount++;
        if (fileCount > MAX_FILE_COUNT) {
          zipfile.close();
          fs.rmSync(extractDir, { recursive: true, force: true });
          return reject(new AppError(`Archive contains too many files (>${MAX_FILE_COUNT})`, 400, 'ZIP_TOO_MANY_FILES'));
        }

        // Path traversal guard: resolve the entry path and ensure it stays within extractDir
        const entryName = entry.fileName;
        const resolvedPath = path.resolve(extractDir, entryName);

        if (!resolvedPath.startsWith(extractDir + path.sep) && resolvedPath !== extractDir) {
          zipfile.close();
          fs.rmSync(extractDir, { recursive: true, force: true });
          return reject(new AppError('Path traversal attempt detected in ZIP', 400, 'ZIP_PATH_TRAVERSAL'));
        }

        // Reject symbolic links (could point outside the workspace once extracted)
        const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (unixMode === 0o120000) {
          zipfile.close();
          fs.rmSync(extractDir, { recursive: true, force: true });
          return reject(new AppError('Symbolic links are not allowed in uploaded archives', 400, 'ZIP_SYMLINK'));
        }
        // Per-entry compression-ratio guard (classic ZIP bomb signature)
        if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO && entry.uncompressedSize > 1024 * 1024) {
          zipfile.close();
          fs.rmSync(extractDir, { recursive: true, force: true });
          return reject(new AppError(`ZIP bomb detected: entry compression ratio exceeds ${MAX_COMPRESSION_RATIO}:1`, 400, 'ZIP_BOMB'));
        }
        if (entry.uncompressedSize > MAX_UNZIPPED_SIZE) {
          zipfile.close();
          fs.rmSync(extractDir, { recursive: true, force: true });
          return reject(new AppError('ZIP bomb detected: declared entry size exceeds limit', 400, 'ZIP_BOMB'));
        }
        // Skip dangerous file types
        const dangerousExts = ['.exe', '.bat', '.sh', '.ps1', '.cmd', '.msi', '.dll', '.so', '.dylib'];
        if (dangerousExts.includes(path.extname(entryName).toLowerCase())) {
          skipped++;
          zipfile.readEntry(); // skip
          return;
        }

        if (/\/$/.test(entryName)) {
          // Directory entry
          fs.mkdirSync(resolvedPath, { recursive: true });
          zipfile.readEntry();
        } else {
          // File entry
          fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
          zipfile.openReadStream(entry, (streamErr, readStream) => {
            if (streamErr) {
              zipfile.readEntry();
              return;
            }
            let entrySize = 0;
            const writeStream = fs.createWriteStream(resolvedPath);
            readStream.on('data', (chunk) => {
              entrySize += chunk.length;
              totalSize += chunk.length;
              if (totalSize > MAX_UNZIPPED_SIZE && !rejected) {
                rejected = true;
                zipfile.close();
                readStream.destroy();
                writeStream.destroy();
                fs.rmSync(extractDir, { recursive: true, force: true });
                reject(new AppError('ZIP bomb detected: extracted size exceeds 200MB limit', 400, 'ZIP_BOMB'));
              }
            });
            readStream.pipe(writeStream);
            writeStream.on('close', () => zipfile.readEntry());
            writeStream.on('error', () => zipfile.readEntry());
          });
        }
      });

      zipfile.on('end', () => {
        if (!rejected) resolve({ extractDir, sessionId, totalSize, fileCount, skipped });
      });

      zipfile.on('error', (zipErr) => {
        fs.rmSync(extractDir, { recursive: true, force: true });
        reject(new AppError('ZIP extraction failed: ' + zipErr.message, 400, 'ZIP_EXTRACT_FAILED'));
      });
    });
  });
};

/**
 * Analyse the extracted project directory.
 * Returns structured metadata about the project.
 */
const analyseProject = async (extractDir) => {
  const analysis = {
    technology: 'unknown',
    hasPackageJson: false,
    hasTestScript: false,
    testScript: null,
    buildScript: null,
    startScript: null,
    dependencies: [],
    devDependencies: [],
    sourceFiles: 0,
    testFiles: 0,
    configFiles: [],
    analysisNotes: '',
    checks: [],
  };

  // Look for package.json (Node/JS project)
  const pkgPath = findFile(extractDir, 'package.json', 3);
  if (pkgPath) {
    analysis.hasPackageJson = true;
    analysis.packageDir = path.dirname(pkgPath);
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      analysis.dependencies = Object.keys(pkg.dependencies || {});
      analysis.devDependencies = Object.keys(pkg.devDependencies || {});

      const scripts = pkg.scripts || {};
      analysis.testScript = scripts.test || null;
      analysis.buildScript = scripts.build || null;
      analysis.startScript = scripts.start || scripts.dev || null;
      analysis.hasTestScript = !!scripts.test && scripts.test !== 'echo "Error: no test specified" && exit 1';

      // Detect technology
      const allDeps = [...analysis.dependencies, ...analysis.devDependencies];
      if (allDeps.some((d) => ['react', 'react-dom'].includes(d))) {
        analysis.technology = allDeps.includes('vite') ? 'react+vite' : 'react';
      } else if (allDeps.includes('express')) {
        analysis.technology = 'express';
      } else if (allDeps.includes('typescript')) {
        analysis.technology = 'typescript';
      } else if (analysis.hasPackageJson) {
        analysis.technology = 'nodejs';
      }

      analysis.checks.push({
        name: 'package.json found',
        status: 'passed',
        detail: `Technology detected: ${analysis.technology}`,
      });

      if (!analysis.hasTestScript) {
        analysis.checks.push({
          name: 'Test script',
          status: 'warning',
          detail: 'No test script found in package.json. Cannot execute automated tests.',
        });
      } else {
        analysis.checks.push({
          name: 'Test script',
          status: 'passed',
          detail: `Test command: ${analysis.testScript}`,
        });
      }
    } catch (parseErr) {
      analysis.checks.push({
        name: 'package.json parse',
        status: 'failed',
        detail: 'package.json could not be parsed: ' + parseErr.message,
      });
    }
  } else {
    analysis.checks.push({
      name: 'package.json',
      status: 'warning',
      detail: 'No package.json found. This may not be a supported Node.js/JavaScript project.',
    });
  }

  // Count source and test files
  const counts = countFiles(extractDir);
  analysis.sourceFiles = counts.sourceFiles;
  analysis.testFiles = counts.testFiles;
  analysis.configFiles = counts.configFiles;

  analysis.checks.push({
    name: 'Source files',
    status: analysis.sourceFiles > 0 || analysis.testFiles > 0 ? 'passed' : 'warning',
    detail: `${analysis.sourceFiles} source files, ${analysis.testFiles} test files found`,
  });

  if (analysis.sourceFiles > 0 && analysis.testFiles === 0) {
    analysis.checks.push({
      name: 'Automated test files missing',
      checkType: 'test_script',
      status: 'warning',
      severity: 'medium',
      detail: `Detected ${analysis.sourceFiles} source files but 0 test files (*.test.*, *.spec.*, __tests__).`,
    });
  }

  // Check if a .env file was bundled inside the archive
  const envFile = findFile(extractDir, '.env', 2);
  if (envFile) {
    analysis.checks.push({
      name: 'Bundled .env secret risk',
      checkType: 'static_analysis',
      status: 'failed',
      severity: 'high',
      sourceFile: path.relative(extractDir, envFile),
      detail: 'A .env file was included in the archive — environment secrets should never be packaged.',
    });
  }

  // Bounded static scan for dangerous patterns
  const staticFindings = scanSourceFiles(extractDir);
  for (const finding of staticFindings.slice(0, 10)) {
    analysis.checks.push(finding);
  }

  // Check for common config files
  const configsToCheck = ['tsconfig.json', '.eslintrc.js', '.eslintrc.json', 'vite.config.js', 'jest.config.js'];
  for (const cfg of configsToCheck) {
    if (findFile(extractDir, cfg, 2)) {
      analysis.configFiles.push(cfg);
    }
  }

  return analysis;
};

/**
 * Lightweight bounded static scan for risky constructs (eval, innerHTML, hardcoded secrets).
 */
const scanSourceFiles = (extractDir) => {
  const findings = [];
  const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
  const EXTS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
  const PATTERNS = [
    {
      name: 'Use of eval()',
      regex: /\beval\s*\(/,
      severity: 'high',
      detail: 'Dynamic eval() execution detected — potential code injection risk.',
    },
    {
      name: 'Direct innerHTML assignment',
      regex: /\.innerHTML\s*=/,
      severity: 'medium',
      detail: 'Direct innerHTML assignment detected — verify sanitization to prevent XSS.',
    },
    {
      name: 'Potential hardcoded secret literal',
      regex: /(?:api[_-]?key|secret[_-]?key|private[_-]?key)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/i,
      severity: 'critical',
      detail: 'Possible hardcoded API key or secret literal found in source code.',
    },
  ];

  let scanned = 0;
  const grouped = new Map();
  const walk = (dir, depth = 0) => {
    if (depth > 6 || scanned >= 200 || grouped.size >= 15) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (scanned >= 200 || grouped.size >= 15) break;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile() && EXTS.has(path.extname(entry.name).toLowerCase())) {
        const fullPath = path.join(dir, entry.name);
        try {
          const stat = fs.statSync(fullPath);
          if (stat.size > 200 * 1024) continue;
          scanned++;
          const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
          const rel = path.relative(extractDir, fullPath);
          for (let i = 0; i < lines.length; i++) {
            for (const pat of PATTERNS) {
              if (pat.regex.test(lines[i])) {
                const key = `${rel}::${pat.name}`;
                if (!grouped.has(key)) {
                  grouped.set(key, { pat, rel, lines: [] });
                }
                grouped.get(key).lines.push(i + 1);
              }
            }
          }
        } catch {}
      }
    }
  };
  walk(extractDir);
  for (const { pat, rel, lines } of grouped.values()) {
    const shownLines = lines.slice(0, 6).join(', ') + (lines.length > 6 ? `, +${lines.length - 6} more` : '');
    findings.push({
      name: pat.name,
      checkType: 'static_analysis',
      status: pat.severity === 'critical' || pat.severity === 'high' ? 'failed' : 'warning',
      severity: pat.severity,
      sourceFile: rel,
      sourceLine: lines[0],
      detail: `${pat.detail} (${rel}: line${lines.length > 1 ? 's' : ''} ${shownLines})`,
    });
  }
  return findings;
};

/**
 * Find a file by name within a directory, up to maxDepth levels deep.
 */
const findFile = (dir, fileName, maxDepth = 2, currentDepth = 0) => {
  if (currentDepth > maxDepth) return null;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === fileName && entry.isFile()) {
        return path.join(dir, entry.name);
      }
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
        const found = findFile(path.join(dir, entry.name), fileName, maxDepth, currentDepth + 1);
        if (found) return found;
      }
    }
  } catch {}
  return null;
};

/**
 * Count source and test files recursively (excludes node_modules, .git).
 */
const countFiles = (dir, depth = 0) => {
  const result = { sourceFiles: 0, testFiles: 0, configFiles: [] };
  if (depth > 8) return result;

  const SOURCE_EXTS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'];
  const TEST_PATTERNS = ['.test.', '.spec.', '__tests__'];
  const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);

  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const sub = countFiles(path.join(dir, entry.name), depth + 1);
        result.sourceFiles += sub.sourceFiles;
        result.testFiles += sub.testFiles;
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (SOURCE_EXTS.includes(ext)) {
          if (TEST_PATTERNS.some((p) => entry.name.includes(p))) {
            result.testFiles++;
          } else {
            result.sourceFiles++;
          }
        }
      }
    }
  } catch {}

  return result;
};

/**
 * Clean up an extracted temporary directory.
 */
const cleanupExtractDir = (extractDir) => {
  try {
    if (extractDir && fs.existsSync(extractDir)) {
      fs.rmSync(extractDir, { recursive: true, force: true });
      logger.info(`Cleaned up temp extraction dir: ${extractDir}`);
    }
  } catch (err) {
    logger.error(`Failed to clean up extraction dir ${extractDir}: ${err.message}`);
  }
};

module.exports = {
  validateZipFile,
  extractZip,
  analyseProject,
  cleanupExtractDir,
  MAX_ZIP_SIZE_BYTES,
};

