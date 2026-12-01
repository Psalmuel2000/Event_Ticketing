globalThis.Scalar?.createApiReference('#app', {
  url: '/openapi.json',
  // Sign in through /api/auth/login, then use the returned bearer token.
  authentication: { preferredSecurityScheme: 'BearerAuth' },
});
