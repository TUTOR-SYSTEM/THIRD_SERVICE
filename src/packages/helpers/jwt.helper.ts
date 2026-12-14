/**
 * TTL mặc định (giây). Ghi đè bằng env:
 * - `JWT_ACCESS_EXPIRES_SECONDS` (mặc định 3 giờ)
 * - `JWT_REFRESH_EXPIRES_SECONDS` (mặc định 7 ngày)
 *
 * Secret: dùng UUID (v4) trong `.env` cho `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET`
 * (xem `.env.example`).
 */
export const DEFAULT_JWT_ACCESS_EXPIRES_SECONDS = 60 * 60 * 3; // 3h
export const DEFAULT_JWT_REFRESH_EXPIRES_SECONDS = 60 * 60 * 24 * 7; // 7d

export type JwtTokenTyp = 'access' | 'refresh';

/** Matches DB `user_role` enum — embedded on access JWTs for route guards. */
export type JwtUserRole = 'STUDENT' | 'ADMIN' | 'TUTOR' | 'PARENT';

export type JwtAccessPayload = {
  sub: string;
  email: string;
  typ: 'access';
  role: JwtUserRole;
};

export type JwtRefreshPayload = {
  sub: string;
  email: string;
  typ: 'refresh';
};

export type JwtPayload = JwtAccessPayload | JwtRefreshPayload;

/** Secrets + TTLs for access and refresh JWTs */
export type JwtTokensConfig = {
  accessSecret: string;
  accessExpiresIn: number;
  refreshSecret: string;
  refreshExpiresIn: number;
};
