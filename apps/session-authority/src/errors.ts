export class HttpError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
		this.name = new.target.name;
	}
}

export class BadRequestError extends HttpError {
	constructor(message = 'Bad request') {
		super(400, message);
	}
}

export class UnauthorizedError extends HttpError {
	constructor(message = 'Unauthorized') {
		super(401, message);
	}
}

export class NotFoundError extends HttpError {
	constructor(message = 'Not found') {
		super(404, message);
	}
}

export class MethodNotAllowedError extends HttpError {
	constructor(message = 'Method not allowed') {
		super(405, message);
	}
}

export class InternalServerError extends HttpError {
	constructor(message = 'Internal server error') {
		super(500, message);
	}
}
