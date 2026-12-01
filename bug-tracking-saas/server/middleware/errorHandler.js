const logger = require('../utils/logger');
const { errorResponse } = require('../utils/response');

const errorHandler = (err, req, res, next) => {
  let error = { ...err };
  error.message = err.message;
  error.code = err.code || 'INTERNAL_ERROR';

  // Log the error
  if (err.isOperational) {
    logger.warn(`Operational error: ${err.code} - ${err.message}`, {
      path: req.path,
      method: req.method,
      userId: req.userId,
    });
  } else {
    logger.error(`Unexpected error: ${err.message}`, {
      stack: err.stack,
      path: req.path,
      method: req.method,
      userId: req.userId,
    });
  }

  // Mongoose duplicate key error
  if (err.code === 11000) {
    const field = Object.keys(err.keyValue || {})[0];
    error.message = `${field ? field.charAt(0).toUpperCase() + field.slice(1) : 'Value'} already exists`;
    error.statusCode = 409;
    error.code = 'DUPLICATE_KEY';
    error.details = field ? [{ field, reason: 'already_exists' }] : [];
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    const details = Object.values(err.errors).map((e) => ({
      field: e.path,
      reason: e.message,
    }));
    error.message = 'Validation failed';
    error.statusCode = 400;
    error.code = 'VALIDATION_ERROR';
    error.details = details;
  }

  // Mongoose cast error (invalid ObjectId)
  if (err.name === 'CastError') {
    error.message = `Invalid ${err.path}: ${err.value}`;
    error.statusCode = 400;
    error.code = 'INVALID_ID';
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError') {
    error.message = 'Invalid token';
    error.statusCode = 401;
    error.code = 'TOKEN_INVALID';
  }

  if (err.name === 'TokenExpiredError') {
    error.message = 'Token expired';
    error.statusCode = 401;
    error.code = 'TOKEN_EXPIRED';
  }

  const statusCode = error.statusCode || 500;

  return errorResponse(res, {
    code: error.code,
    message: error.message,
    details: error.details || [],
  }, statusCode);
};

module.exports = errorHandler;

