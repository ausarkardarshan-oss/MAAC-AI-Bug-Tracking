/**
 * Visual regression: compare a current screenshot with the user-approved baseline for the same
 * project + normalised URL + viewport. Baselines are only ever created/replaced by an explicit
 * user approval (POST /lab/artifacts/:id/approve-baseline) — never automatically.
 */
const { PNG } = require('pngjs');
const pixelmatch = require('pixelmatch');
const { VisualBaseline, TestingArtifact } = require('../../models/TestingLab');
const { readArtifact, saveArtifact } = require('./artifactStore');

const THRESHOLD_PCT = parseFloat(process.env.LAB_VISUAL_DIFF_THRESHOLD_PCT) || 1.0;

/**
 * @returns {Promise<null | {baselineId, diffPct, diffPixels, sizeChanged, diffArtifact?}>} null when no baseline exists
 */
const compareWithBaseline = async ({ orgId, projectId, jobId, urlKey, viewport, currentBuffer }) => {
  const baseline = await VisualBaseline.findOne({ organization: orgId, project: projectId, urlKey, viewport }).lean();
  if (!baseline) return null;
  const art = await TestingArtifact.findOne({ _id: baseline.artifact, organization: orgId }).lean();
  if (!art) return null;
  const a = PNG.sync.read(await readArtifact(art));
  const b = PNG.sync.read(currentBuffer);
  if (a.width !== b.width || a.height !== b.height) {
    return { baselineId: baseline._id, sizeChanged: true, diffPct: 100, diffPixels: null, baselineSize: `${a.width}x${a.height}`, currentSize: `${b.width}x${b.height}` };
  }
  const diff = new PNG({ width: a.width, height: a.height });
  const diffPixels = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.1 });
  const diffPct = Math.round((diffPixels / (a.width * a.height)) * 10000) / 100;
  let diffArtifact;
  if (diffPct >= THRESHOLD_PCT) {
    diffArtifact = await saveArtifact({ orgId, jobId, projectId, type: 'visual_diff', ext: 'png', buffer: PNG.sync.write(diff), description: `Visual diff vs baseline (${diffPct}%)` });
  }
  return { baselineId: baseline._id, sizeChanged: false, diffPct, diffPixels, diffArtifact };
};

module.exports = { compareWithBaseline, THRESHOLD_PCT };
