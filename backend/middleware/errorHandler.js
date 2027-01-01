const { HTTP_STATUS, ERROR_MESSAGES } = require('../config/constants');

/**
 * Global error handler middleware
 */
/**
 * 1.4.197: what goes into the log. A complete error object of a failed outgoing request (axios)
 * contains the request headers, i.e. the Proxmox/Pangolin API token, and would put it into
 * `docker logs`. Only message, status and the target (without query string) are logged; expected
 * client errors (4xx) get one line, unexpected ones their stack.
 */
function logError(err, req) {
  const status = err?.status || err?.statusCode || 500;
  const where = `${req?.method || ''} ${String(req?.originalUrl || '').split('?')[0]}`.trim();
  if (err?.isAxiosError || err?.config?.url) {
    const target = `${String(err.config?.baseURL || '')}${String(err.config?.url || '').split('?')[0]}`;
    console.error(`Error: ${where} -> outgoing request failed (${err.code || err.response?.status || 'no response'}) ${target}: ${err.message}`);
    return;
  }
  if (Number(status) >= 400 && Number(status) < 500) {
    console.error(`Error: ${where} -> ${status} ${err?.message || ''}`);
    return;
  }
  console.error('Error: %s ->', where, err?.stack || err?.message || String(err));
}

function errorHandler(err, req, res, next) {
  logError(err, req);

  // Default error response
  let status = err.status || err.statusCode || HTTP_STATUS.INTERNAL_SERVER_ERROR;
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    status = HTTP_STATUS.INTERNAL_SERVER_ERROR;
  }
  let message = err.message || ERROR_MESSAGES.SERVER_ERROR;
  let error = err.error || 'Internal Server Error';

  // 1.4.197: malformed JSON / oversized bodies are client errors with a fixed text
  if (err.type === 'entity.parse.failed') { status = HTTP_STATUS.BAD_REQUEST; message = 'The request could not be read (invalid JSON)'; error = 'Bad Request'; }
  if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large'; error = 'Payload Too Large'; }
  // Programming errors (e.g. "Cannot read properties of undefined") never send their internals
  // to the browser. Errors with a reason written for the user keep their text.
  if (status >= 500 && [TypeError, ReferenceError, RangeError, SyntaxError, EvalError].some((type) => err instanceof type)) {
    message = ERROR_MESSAGES.SERVER_ERROR;
  }

  // Handle specific error types
  if (err.code === 'SQLITE_CONSTRAINT') {
    status = HTTP_STATUS.CONFLICT;
    message = 'Resource already exists';
    error = 'Conflict';
  }

  if (err.code === 'SQLITE_ERROR') {
    // Never expose SQLite parser/schema details to clients. They can reveal
    // table/column names and make probing an application much easier.
    status = HTTP_STATUS.INTERNAL_SERVER_ERROR;
    message = ERROR_MESSAGES.SERVER_ERROR;
    error = 'Database Error';
  }

  // Validation errors
  if (err.validationErrors) {
    status = HTTP_STATUS.BAD_REQUEST;
    return res.status(status).json({
      error: 'Validation Error',
      validationErrors: err.validationErrors
    });
  }

  // Send error response
  res.status(status).json({
    error,
    message,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack })
  });
}

/**
 * Create custom error
 */
class AppError extends Error {
  constructor(message, status = HTTP_STATUS.INTERNAL_SERVER_ERROR) {
    super(message);
    this.status = status;
    this.error = 'AppError';
  }
}

module.exports = {
  errorHandler,
  AppError
};
