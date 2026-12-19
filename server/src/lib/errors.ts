import type { ErrorRequestHandler } from 'express'
import { ZodError } from 'zod'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly nextStartAt?: string,
  ) {
    super(message)
  }
}

export const handleError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof ApiError) {
    res.status(error.status).json({
      code: error.code,
      message: error.message,
      fields: error.fields,
      next_start_at: error.nextStartAt,
    })
    return
  }
  if (error instanceof ZodError) {
    const fields = Object.fromEntries(error.issues.map((issue) => [issue.path.join('.') || 'body', issue.message]))
    res.status(400).json({ code: 'INVALID_INPUT', message: 'Check the submitted values.', fields })
    return
  }
  if (error instanceof URIError && 'status' in error && error.status === 400) {
    res.status(400).json({ code: 'INVALID_URL', message: 'Check the URL encoding.', fields: {} })
    return
  }
  if (['entity.parse.failed', 'entity.too.large', 'charset.unsupported', 'encoding.unsupported'].includes(error.type)) {
    res.status(error.status).json({ code: 'INVALID_BODY', message: 'The request body could not be read.', fields: {} })
    return
  }
  if (['23505','23503'].includes(error.code)) {
    res.status(409).json({code:'CONFLICT',message:'Check for duplicate or missing records.',fields:{}})
    return
  }
  console.error(error.code ?? error.name)
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.', fields: {} })
}
