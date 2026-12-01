/**
 * Private evidence storage for the Testing Lab (screenshots, traces, reports, visual baselines).
 *
 * Files live under LAB_ARTIFACT_DIR (default server/storage/lab-artifacts), which is NOT served
 * statically. Clients fetch them through GET /api/v1/lab/artifacts/:id, which enforces org scope.
 * MongoDB stores only metadata + a relative storageKey (never file contents).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { TestingArtifact } = require('../../models/TestingLab');

const ROOT = path.resolve(process.env.LAB_ARTIFACT_DIR || path.join(__dirname, '..', '..', 'storage', 'lab-artifacts'));

const MIME = { png: 'image/png', jpg: 'image/jpeg', zip: 'application/zip', json: 'application/json', txt: 'text/plain', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', html: 'text/html' };

const safeSeg = (s) => String(s || 'x').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'x';

/** Resolve a storageKey to an absolute path, refusing anything that escapes ROOT. */
const resolveKey = (storageKey) => {
  const abs = path.resolve(ROOT, String(storageKey || ''));
  if (!abs.startsWith(ROOT + path.sep)) throw new Error('Invalid artifact key');
  return abs;
};

/**
 * Persist a buffer and create its TestingArtifact record.
 * @returns {Promise<import('mongoose').Document>}
 */
const saveArtifact = async ({ orgId, jobId, projectId, type, ext = 'png', buffer, description, checkRef, viewport, pageUrl }) => {
  const rel = path.join(safeSeg(orgId), safeSeg(jobId), `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${safeSeg(ext)}`);
  const abs = resolveKey(rel);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  await fs.promises.writeFile(abs, buffer);
  const hasValidJobId = mongoose.Types.ObjectId.isValid(String(jobId || ''));
  return TestingArtifact.create({
    organization: orgId,
    ...(hasValidJobId ? { job: jobId } : {}),
    project: projectId,
    artifactType: type,
    fileName: path.basename(rel),
    storageKey: rel.split(path.sep).join('/'),
    mimeType: MIME[ext] || 'application/octet-stream',
    sizeBytes: buffer.length,
    description: description ? String(description).slice(0, 500) : undefined,
    checkRef,
    ...(viewport ? { viewport } : {}),
    ...(pageUrl ? { pageUrl: String(pageUrl).slice(0, 2000) } : {}),
  });
};

const readArtifact = (artifact) => fs.promises.readFile(resolveKey(artifact.storageKey));
const artifactPath = (artifact) => resolveKey(artifact.storageKey);

/** Remove all artifacts for a job from disk (DB records are removed by the caller). */
const removeJobFiles = async (orgId, jobId) => {
  const dir = resolveKey(path.join(safeSeg(orgId), safeSeg(jobId), 'x')).replace(/[\\/]x$/, '');
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
};

module.exports = { saveArtifact, readArtifact, artifactPath, resolveKey, removeJobFiles, ROOT };
