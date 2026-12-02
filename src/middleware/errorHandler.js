import { AppError } from '../utils/errors.js';

export function notFoundHandler(req, _res, next) {
  next(new AppError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    const body = { error: err.message };
    if (err.details !== undefined) {
      body.details = err.details;
    }
    return res.status(err.statusCode).json(body);
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Malformed JSON in request body.' });
  }

  const message = typeof err?.message === 'string' ? err.message : '';
  if (err?.code === 'ERR_SQLITE_ERROR') {
    if (message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'A record with that unique value already exists.' });
    }
    if (message.includes('FOREIGN KEY constraint failed')) {
      return res.status(409).json({
        error: 'Operation violates a reference constraint (referenced record missing or still in use).',
      });
    }
    if (message.includes('CHECK constraint failed')) {
      return res.status(400).json({ error: 'One or more field values failed validation constraints.' });
    }
  }

  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error.' });
}
