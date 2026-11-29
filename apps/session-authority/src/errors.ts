import type { ErrorType } from './types';

export class HttpError extends Error {
	readonly status: number;
	readonly errorType: ErrorType;

	constructor(status: number, message: string, errorType: ErrorType) {
		super(message);
		this.status = status;
		this.errorType = errorType;
		this.name = new.target.name;
	}
}

export class BadRequestError extends HttpError {
	constructor(message = 'Bad request', errorType: ErrorType = 'internal_server_error') {
		super(400, message, errorType);
	}
}

export class UnauthorizedError extends HttpError {
	constructor(message = 'Unauthorized', errorType: ErrorType = 'internal_server_error') {
		super(401, message, errorType);
	}
}

export class ForbiddenError extends HttpError {
	constructor(message = 'Forbidden', errorType: ErrorType = 'internal_server_error') {
		super(403, message, errorType);
	}
}

export class NotFoundError extends HttpError {
	constructor(message = 'Not found', errorType: ErrorType = 'internal_server_error') {
		super(404, message, errorType);
	}
}

export class MethodNotAllowedError extends HttpError {
	constructor(message = 'Method not allowed', errorType: ErrorType = 'method_not_allowed') {
		super(405, message, errorType);
	}
}

export class InternalServerError extends HttpError {
	constructor(message = 'Internal server error', errorType: ErrorType = 'internal_server_error') {
		super(500, message, errorType);
	}
}
