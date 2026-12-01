/**
 * ZIP project testing engine (worker process only).
 * Uploaded code is NEVER executed in this process: static analysis reads files as text, and every
 * command (install, lint, type-check, build, tests, audit) runs in the Docker sandbox (sandboxService).
 */
const { TestingJob, TestingCheck } = require('../../models/TestingLab');
const { extractZip, analyseProject, cleanupExtractDir } = require('../zipAnalysisService');

const mapStatus = (s) => (['passed', 'failed', 'warning'].includes(s) ? s : 'skipped');

const runZipJob = async (job, ctx) => {
  let extractDir = null;
  try {
    await ctx.setStatus('preparing', 'Validating and extracting ZIP…');
    await ctx.progress({ phase: 'scanning' });
    const extracted = await extractZip(job.zipFilePath, ctx.orgId);
    extractDir = extracted.extractDir;
    await ctx.log('info', `Extracted ${extracted.fileCount} entries (${Math.round(extracted.totalSize / 1024)} KB)${extracted.skipped ? `, skipped ${extracted.skipped} unsafe entr${extracted.skipped === 1 ? 'y' : 'ies'}` : ''}`);
    await ctx.checkpoint();

    await ctx.setStatus('running', 'Analysing project structure…');
    await ctx.progress({ phase: 'discovering' });
    const analysis = await analyseProject(extractDir);
    const checks = (analysis.checks || []).map((c) => ({
      organization: ctx.orgId, job: ctx.jobId, project: ctx.projectId,
      checkType: c.checkType || 'static_analysis', name: c.name, status: mapStatus(c.status),
      category: c.category || (c.checkType === 'build_check' ? 'Build' : 'Code Quality'),
      module: c.sourceFile ? c.sourceFile.split(/[\\/]/)[0] : undefined,
      actualResult: ['passed', 'skipped'].includes(c.status) ? c.detail : undefined,
      errorMessage: ['failed', 'warning'].includes(c.status) ? c.detail : undefined,
      sourceFile: c.sourceFile, sourceLine: c.sourceLine,
      severity: c.severity || (c.status === 'failed' ? 'high' : c.status === 'warning' ? 'medium' : 'info'),
    }));
    if (checks.length) await TestingCheck.insertMany(checks);
    await ctx.log('info', `Static analysis: ${analysis.technology} project, ${analysis.sourceFiles} source file(s), ${checks.length} finding(s)`);

    await TestingJob.updateOne({ _id: ctx.jobId }, {
      $set: {
        projectAnalysis: {
          technology: analysis.technology, hasPackageJson: analysis.hasPackageJson, hasTestScript: analysis.hasTestScript,
          testScript: analysis.testScript, buildScript: analysis.buildScript, startScript: analysis.startScript,
          dependencies: (analysis.dependencies || []).slice(0, 50), devDependencies: (analysis.devDependencies || []).slice(0, 50),
          sourceFiles: analysis.sourceFiles, testFiles: analysis.testFiles,
          analysisNotes: [`Technology: ${analysis.technology}`, `Source files: ${analysis.sourceFiles}`, `Test files: ${analysis.testFiles}`,
            analysis.hasTestScript ? `Test command: ${analysis.testScript}` : 'No test script found'].join('\n'),
        },
      },
    });

    await ctx.checkpoint();
    const { runSandboxPipeline } = require('./sandboxService');
    await ctx.progress({ phase: 'executing' });
    const sandbox = await runSandboxPipeline({ job, ctx, extractDir, analysis });
    await TestingJob.updateOne({ _id: ctx.jobId }, {
      $set: { sandboxAvailable: sandbox.available, 'projectAnalysis.analysisNotes': [
        `Technology: ${analysis.technology}`, `Source files: ${analysis.sourceFiles}`, `Test files: ${analysis.testFiles}`,
        analysis.hasTestScript ? `Test command: ${analysis.testScript}` : 'No test script found',
        sandbox.available ? `Sandbox stages run: ${sandbox.stagesRun.join(', ') || 'none'}` : `Sandbox unavailable: ${sandbox.reason}`,
      ].join('\n') },
    });
    return { analysis, sandbox, aiState: { enabled: true, errors: [] } };
  } finally {
    if (extractDir) cleanupExtractDir(extractDir);
  }
};

module.exports = { runZipJob };
