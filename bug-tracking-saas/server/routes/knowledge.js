const express = require('express');
const router = express.Router();
const { authenticate, requireOrgAccess } = require('../middleware/auth');
const knowledgeController = require('../controllers/knowledgeController');
require('express-async-errors');

router.use(authenticate);
router.use(requireOrgAccess());

router.get('/', knowledgeController.getArticles);
router.post('/', knowledgeController.createArticle);
router.get('/:id', knowledgeController.getArticle);
router.put('/:id', knowledgeController.updateArticle);
router.delete('/:id', knowledgeController.deleteArticle);

module.exports = router;

