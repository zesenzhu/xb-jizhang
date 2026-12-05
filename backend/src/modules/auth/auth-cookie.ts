import type { CookieOptions, Response } from 'express';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from './auth.guard';

/** 与 Cookie 写入时保持一致，避免登出或改密后因 Path 不同而留下凭证。 */
export function getAuthCookieOptions(
  maxAgeSeconds: number,
  path = '/',
): CookieOptions {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path,
    maxAge: maxAgeSeconds * 1000,
  };
}

export function clearAuthCookies(response: Response): void {
  response.clearCookie(ACCESS_TOKEN_COOKIE, getAuthCookieOptions(0));
  response.clearCookie(
    REFRESH_TOKEN_COOKIE,
    getAuthCookieOptions(0, '/api/auth'),
  );
}
