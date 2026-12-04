import { NextResponse, type NextRequest } from 'next/server';

const PROTECTED_PREFIXES = [
  '/dashboard',
  '/workbench',
  '/leads',
  '/companies',
  '/campaigns',
  '/pipeline',
  '/review-queue',
  '/analytics',
  '/organizations',
  '/services',
  '/audit-center',
  '/settings',
];

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get('access_token')?.value);

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (isProtected && !hasSession) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('next', pathname);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === '/login' && hasSession) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/login',
    '/dashboard/:path*',
    '/workbench/:path*',
    '/leads/:path*',
    '/companies/:path*',
    '/campaigns/:path*',
    '/pipeline/:path*',
    '/review-queue/:path*',
    '/analytics/:path*',
    '/organizations/:path*',
    '/services/:path*',
    '/audit-center/:path*',
    '/settings/:path*',
  ],
};
