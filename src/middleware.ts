import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

/**
 * Each call to the database gets 4 seconds, then one more try on a fresh
 * connection. The database sits behind a tunnel whose entry points sometimes
 * hang (Tailscale, 20 Dec): a hung call used to hold the page until Netlify
 * killed it («edge function timed out»); a second try usually lands on a
 * working entry point.
 */
const ATTEMPT_MS = 4000
const quickFetch: typeof fetch = async (input, init) => {
    for (let attempt = 1; ; attempt++) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), ATTEMPT_MS)
        try {
            return await fetch(input, { ...init, signal: controller.signal })
        } catch (e) {
            if (attempt >= 2 || init?.signal?.aborted) throw e
        } finally {
            clearTimeout(timer)
        }
    }
}

export async function middleware(request: NextRequest) {
    try {
        let response = NextResponse.next({
            request: {
                headers: request.headers,
            },
        })

        // FALLBACK: Hardcoded keys to unblock Vercel deployment issues
        const FALLBACK_URL = "https://telkkknuygjejmqcvyev.supabase.co";
        const FALLBACK_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRlbGtra251eWdqZWptcWN2eWV2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjY1MTU5NDAsImV4cCI6MjA4MjA5MTk0MH0.7q4Vyfz0CxAHCy49bKU6iy9xay0IxsqtMe4UATcg_cU";

        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || FALLBACK_URL;
        const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_KEY;

        // Validation: If essential envs are missing, we cannot verify security.
        // We should redirect to an error page or Login, but Login also needs these.
        // We'll proceed to Login which might show a client-side error, better than open access.
        if (!supabaseUrl || !supabaseKey) {
            console.error("Middleware: Missing Env Vars");
            // Fall through to redirect logic below as 'user' will be null
        }

        // 1. Create Supabase Client to check Auth
        // Pass empty strings if missing to avoid immediate crash, but logic will fail gracefully (no user)
        const supabase = createServerClient(
            supabaseUrl || "",
            supabaseKey || "",
            {
                global: { fetch: quickFetch },
                cookies: {
                    getAll() {
                        return request.cookies.getAll()
                    },
                    setAll(cookiesToSet) {
                        cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
                        response = NextResponse.next({
                            request,
                        })
                        cookiesToSet.forEach(({ name, value, options }) =>
                            response.cookies.set(name, value, options)
                        )
                    },
                },
            }
        )

        // A link the app fetches ahead of a click (the menu prefetches every
        // page it shows): no sign-in check. Each check is a call to Supabase
        // Auth that its logs count (3,900 a day, mostly these), and a prefetch
        // shows nothing by itself: the pages read their data as the signed-in
        // user, which the database checks on every read.
        if (request.headers.get('next-router-prefetch')) return response

        // 2. Get User
        // getClaims() checks the token's signature here, with the project's
        // public key, instead of asking Supabase on every page (1,450 calls a
        // day). A project that still signs with the old shared secret is
        // asked, as getUser() did. Either way the token is verified.
        const { data: session, error: authError } = await supabase.auth.getClaims()
        const user = session?.claims ? { email: session.claims.email } : null

        // The database did not answer (not "signed out"): let the page load
        // instead of throwing the user out to /login. The page reads its data
        // as the signed-in user, which the database checks on every read.
        if (!user && authError?.name === 'AuthRetryableFetchError') {
            console.warn('Middleware: auth check unreachable, letting the page through:', authError.message)
            return response
        }

        // 3. Define Protected Logic
        const isLoginPage = request.nextUrl.pathname.startsWith('/login')
        const isRegisterPage = request.nextUrl.pathname.startsWith('/register')
        const isForgotPage = request.nextUrl.pathname.startsWith('/forgot-password')
        const isUpdatePasswordPage = request.nextUrl.pathname.startsWith('/update-password')
        const isAuthCallback = request.nextUrl.pathname.startsWith('/auth')
        const isLandingPage = request.nextUrl.pathname.startsWith('/landing')
        // The privacy policy Meta links to from the WhatsApp app: public.
        const isPrivacyPage = request.nextUrl.pathname.startsWith('/privacy')
        // Sentry's tunnel (next.config.ts `tunnelRoute`). It must stay open:
        // reports are posted by signed-out visitors too, and redirecting them
        // to /login swallows every crash report — including the ones from
        // users who cannot get past login in the first place.
        const isMonitoring = request.nextUrl.pathname.startsWith('/monitoring')
        const isStatic = request.nextUrl.pathname.startsWith('/_next') ||
            request.nextUrl.pathname.includes('.') ||
            request.nextUrl.pathname.startsWith('/api')

        // 4. Redirect Rules

        // If user is NOT logged in AND trying to access a protected page
        if (!user && request.nextUrl.pathname !== '/' && !isLandingPage && !isPrivacyPage && !isLoginPage && !isRegisterPage && !isForgotPage && !isUpdatePasswordPage && !isAuthCallback && !isMonitoring && !request.nextUrl.pathname.includes('.') && !request.nextUrl.pathname.startsWith('/api')) {
            const loginUrl = request.nextUrl.clone()
            loginUrl.pathname = '/login'
            return NextResponse.redirect(loginUrl)
        }

        // If user IS logged in AND trying to access login/register/forgot page
        if (user && (isLoginPage || isRegisterPage || isForgotPage)) {
            const dashboardUrl = request.nextUrl.clone()
            dashboardUrl.pathname = '/dashboard'
            return NextResponse.redirect(dashboardUrl)
        }

        // --- RBAC: Role-Based Access Control ---
        if (user && !isLoginPage && !isRegisterPage && !isForgotPage && !isUpdatePasswordPage && !isAuthCallback && !isMonitoring && !isStatic) {
            const pathname = request.nextUrl.pathname;

            if (pathname.startsWith('/system-admin')) {
                // Explicit check for system-admin route
                const { data: sysAdmin } = await supabase
                    .from('business_users')
                    .select('id')
                    .eq('user_email', user.email)
                    .ilike('role', '%super%')
                    .maybeSingle();
                
                if (!sysAdmin) {
                    const unauthUrl = request.nextUrl.clone();
                    unauthUrl.pathname = '/unauthorized';
                    return NextResponse.redirect(unauthUrl);
                }
            }
        }

        return response
    } catch (e) {
        console.error("Middleware Error:", e);
        // Fail Safe: If error occurs, assume Not Authenticated and Redirect to Login
        // But safeguard against infinite loop if Login itself causes error?
        // Login page should be excluded from logic or handled above.
        // If we are already on Login page, return response (to allow rendering error)
        if (
            request.nextUrl.pathname.startsWith('/login') || 
            request.nextUrl.pathname.startsWith('/register') ||
            request.nextUrl.pathname.startsWith('/forgot-password') ||
            request.nextUrl.pathname.startsWith('/update-password')
        ) {
            return NextResponse.next();
        }

        const loginUrl = request.nextUrl.clone()
        loginUrl.pathname = '/login'
        return NextResponse.redirect(loginUrl)
    }
}

export const config = {
    matcher: [
        /*
         * Every page request except:
         * - _next/static, _next/image, favicon.ico and image files;
         * - /api: route handlers check their own callers (webhook secrets,
         *   CRON_SECRET, the user's session), and this function returned early
         *   for them anyway, after paying for a Supabase auth round trip;
         * - /monitoring: the Sentry tunnel, which must stay open.
         * Router prefetches are skipped too: a dashboard page prefetches every
         * sidebar link, and each prefetch ran this function on the server. The
         * real navigation that follows is still checked.
         */
        {
            source: '/((?!api/|monitoring|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
            missing: [
                { type: 'header', key: 'next-router-prefetch' },
                { type: 'header', key: 'purpose', value: 'prefetch' },
            ],
        },
    ],
}
