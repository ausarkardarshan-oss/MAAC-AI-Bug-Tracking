const Article = require('../models/Article');
const { AppError, successResponse, paginationMeta } = require('../utils/response');

// GET /api/v1/articles
exports.getArticles = async (req, res) => {
  const { category, search, status, page = 1, limit = 20 } = req.query;
  const query = { organization: req.orgId, deletedAt: null };
  if (category) query.category = category;
  if (status) query.status = status;
  if (search) query.$text = { $search: search };

  const [articles, total] = await Promise.all([
    Article.find(query)
      .populate('author', 'firstName lastName avatar')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(parseInt(limit))
      .lean(),
    Article.countDocuments(query),
  ]);

  return successResponse(res, { articles }, 200, paginationMeta(total, page, limit));
};

// POST /api/v1/articles
exports.createArticle = async (req, res) => {
  const { title, content, category, tags, status } = req.body;
  if (!title || !content) throw new AppError('Title and content are required', 400, 'VALIDATION_ERROR');

  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString().slice(-4);

  const article = await Article.create({
    organization: req.orgId,
    title,
    slug,
    content,
    category: category || 'General',
    tags: tags || [],
    status: status || 'draft',
    author: req.userId,
  });

  return successResponse(res, { article }, 201);
};

// GET /api/v1/articles/:id
exports.getArticle = async (req, res) => {
  const article = await Article.findOneAndUpdate(
    { _id: req.params.id, organization: req.orgId, deletedAt: null },
    { $inc: { views: 1 } },
    { new: true }
  ).populate('author', 'firstName lastName avatar email');

  if (!article) throw new AppError('Article not found', 404, 'NOT_FOUND');
  return successResponse(res, { article });
};

// PUT /api/v1/articles/:id
exports.updateArticle = async (req, res) => {
  const article = await Article.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null });
  if (!article) throw new AppError('Article not found', 404, 'NOT_FOUND');

  // Only author or org admin/owner can update
  const isAuthor = article.author.toString() === req.userId;
  const isPrivileged = ['org_owner', 'org_admin', 'project_manager'].includes(req.orgRole);
  if (!isAuthor && !isPrivileged) throw new AppError('Insufficient permissions to edit this article', 403, 'FORBIDDEN');

  const allowedFields = ['title', 'content', 'category', 'tags', 'status'];
  allowedFields.forEach((field) => {
    if (req.body[field] !== undefined) article[field] = req.body[field];
  });

  // Re-generate slug if title changed
  if (req.body.title && req.body.title !== article.title) {
    article.slug = req.body.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now().toString().slice(-4);
  }

  await article.save();
  return successResponse(res, { article });
};

// DELETE /api/v1/articles/:id
exports.deleteArticle = async (req, res) => {
  const article = await Article.findOne({ _id: req.params.id, organization: req.orgId, deletedAt: null });
  if (!article) throw new AppError('Article not found', 404, 'NOT_FOUND');

  const isAuthor = article.author.toString() === req.userId;
  const isPrivileged = ['org_owner', 'org_admin'].includes(req.orgRole);
  if (!isAuthor && !isPrivileged) throw new AppError('Insufficient permissions to delete this article', 403, 'FORBIDDEN');

  article.deletedAt = new Date();
  await article.save();

  return successResponse(res, { message: 'Article deleted successfully' });
};


