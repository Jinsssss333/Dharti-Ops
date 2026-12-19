import type { ErrorRequestHandler } from 'express'
import { ZodError } from 'zod'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message)
  }
}

export const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ApiError) {
    res.status(error.status).json({ code: error.code, message: error.message, fields: error.fields })
    return
  }
  if (error instanceof ZodError) {
    const fields = Object.fromEntries(error.issues.map((issue) => [issue.path.join('.') || 'body', issue.message]))
    res.status(400).json({ code: 'INVALID_INPUT', message: 'Check the submitted values.', fields })
    return
  }
  if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
    res.status(error.status).json({ code: 'INVALID_BODY', message: 'The request body could not be read.', fields: {} })
    return
  }
  console.error(error)
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.', fields: {} })
}
