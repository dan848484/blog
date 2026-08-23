import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '../../src/errors';
import { canonicalizeQuery, validateAllowedRoute, type AuthClientConfig } from '../../src/auth';

const makeConfig = (allowedRoutes: string[]): AuthClientConfig => ({
	clientId: 'test-client',
	secret: 'test-secret',
	allowedRoutes,
});

describe('validateAllowedRoute', () => {
	describe('exact path', () => {
		it('allows a matching route', () => {
			const result = validateAllowedRoute('/session/create', makeConfig(['/session/create']));
			expect(result).toBeNull();
		});

		it('denies a non-matching route', () => {
			const result = validateAllowedRoute('/session/validate', makeConfig(['/session/create']));
			expect(result).toBeInstanceOf(ForbiddenError);
			expect(result?.errorType).toBe('auth_client_not_allowed');
		});

		it('denies a path with extra segments', () => {
			const result = validateAllowedRoute('/session/create/extra', makeConfig(['/session/create']));
			expect(result).toBeInstanceOf(ForbiddenError);
		});

		it('denies a shorter path', () => {
			const result = validateAllowedRoute('/session', makeConfig(['/session/create']));
			expect(result).toBeInstanceOf(ForbiddenError);
		});
	});

	describe('path parameter (:param)', () => {
		it('allows any non-empty value for a :param segment', () => {
			const result = validateAllowedRoute(
				'/accounts/yahoo/abc123',
				makeConfig(['/accounts/:provider/:provider_user_id']),
			);
			expect(result).toBeNull();
		});

		it('allows a different provider value for :param', () => {
			const result = validateAllowedRoute(
				'/accounts/google/user-xyz',
				makeConfig(['/accounts/:provider/:provider_user_id']),
			);
			expect(result).toBeNull();
		});

		it('denies when segment count is fewer than the :param route expects', () => {
			const result = validateAllowedRoute(
				'/accounts/yahoo',
				makeConfig(['/accounts/:provider/:provider_user_id']),
			);
			expect(result).toBeInstanceOf(ForbiddenError);
		});

		it('denies when segment count exceeds the :param route', () => {
			const result = validateAllowedRoute(
				'/accounts/yahoo/abc123/extra',
				makeConfig(['/accounts/:provider/:provider_user_id']),
			);
			expect(result).toBeInstanceOf(ForbiddenError);
		});

		it('denies when a literal segment before :param does not match', () => {
			const result = validateAllowedRoute(
				'/users/yahoo/abc123',
				makeConfig(['/accounts/:provider/:provider_user_id']),
			);
			expect(result).toBeInstanceOf(ForbiddenError);
		});
	});

	describe('trailing wildcard (*)', () => {
		it('allows a path under the wildcard prefix', () => {
			const result = validateAllowedRoute('/session/create', makeConfig(['/session/*']));
			expect(result).toBeNull();
		});

		it('allows a different path under the same wildcard prefix', () => {
			const result = validateAllowedRoute('/session/validate', makeConfig(['/session/*']));
			expect(result).toBeNull();
		});

		it('denies a path not matching the wildcard prefix', () => {
			const result = validateAllowedRoute('/accounts/yahoo/sub', makeConfig(['/session/*']));
			expect(result).toBeInstanceOf(ForbiddenError);
		});

		it('allows the prefix root without a trailing slash', () => {
			const result = validateAllowedRoute('/session', makeConfig(['/session/*']));
			expect(result).toBeNull();
		});

		it('allows the exact collection route', () => {
			const result = validateAllowedRoute('/accounts', makeConfig(['/accounts/*']));
			expect(result).toBeNull();
		});
	});

	describe('multiple allowed routes', () => {
		it('allows access when the path matches the first route', () => {
			const config = makeConfig(['/session/create', '/session/validate', '/accounts/:provider/:provider_user_id']);
			expect(validateAllowedRoute('/session/create', config)).toBeNull();
		});

		it('allows access when the path matches a middle route', () => {
			const config = makeConfig(['/session/create', '/session/validate', '/accounts/:provider/:provider_user_id']);
			expect(validateAllowedRoute('/session/validate', config)).toBeNull();
		});

		it('allows access when the path matches the last route', () => {
			const config = makeConfig(['/session/create', '/session/validate', '/accounts/:provider/:provider_user_id']);
			expect(validateAllowedRoute('/accounts/yahoo/sub123', config)).toBeNull();
		});

		it('denies access when the path matches none of the configured routes', () => {
			const config = makeConfig(['/session/create', '/session/validate']);
			const result = validateAllowedRoute('/session/logout', config);
			expect(result).toBeInstanceOf(ForbiddenError);
			expect(result?.errorType).toBe('auth_client_not_allowed');
		});
	});
});

describe('canonicalizeQuery', () => {
	it('returns an empty string for no query params', () => {
		expect(canonicalizeQuery('')).toBe('');
	});

	it('produces the same canonical string regardless of param order', () => {
		const a = canonicalizeQuery('?state=active&q=dan&n=1');
		const b = canonicalizeQuery('?n=1&state=active&q=dan');
		expect(a).toBe(b);
	});

	it('sorts params by key', () => {
		expect(canonicalizeQuery('?b=2&a=1')).toBe('a=1&b=2');
	});

	it('produces a different canonical string when a value changes', () => {
		const original = canonicalizeQuery('?n=1');
		const tampered = canonicalizeQuery('?n=200');
		expect(original).not.toBe(tampered);
	});

	it('produces a different canonical string when a param is added', () => {
		const original = canonicalizeQuery('?state=active');
		const tampered = canonicalizeQuery('?state=active&q=dan');
		expect(original).not.toBe(tampered);
	});

	it('percent-encodes keys and values consistently', () => {
		expect(canonicalizeQuery('?q=hello world')).toBe('q=hello%20world');
	});
});
