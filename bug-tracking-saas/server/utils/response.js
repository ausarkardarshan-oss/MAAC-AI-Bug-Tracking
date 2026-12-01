const { v4: uuidv4 } = require('uuid');

class AppError extends Error {
  constructor(message, statusCode, code, details = []) {
    super(message);
    this.statusCode = statusCode;
    this.code = code || 'INTERNAL_ERROR';
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

const successResponse = (res, data, statusCode = 200, meta = {}) => {
  return res.status(statusCode).json({
    data,
    meta: {
      requestId: uuidv4(),
      version: 1,
      ...meta,
    },
  });
};

const errorResponse = (res, error, statusCode = 500) => {
  return res.status(statusCode).json({
    error: {
      code: error.code || 'INTERNAL_ERROR',
      message: error.message || 'An unexpected error occurred',
      details: error.details || [],
    },
    requestId: uuidv4(),
  });
};

const paginationMeta = (total, page, limit, nextCursor = null) => ({
  total,
  page: parseInt(page),
  limit: parseInt(limit),
  pages: Math.ceil(total / limit),
  nextCursor,
});

module.exports = { AppError, successResponse, errorResponse, paginationMeta };

