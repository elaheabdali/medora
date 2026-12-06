import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

export default createMiddleware(routing);

export const config = {
  // Run on all paths except API routes, Next internals and static files.
  // "/" is listed explicitly so the root redirects to the default locale (/fa).
  matcher: ["/", "/((?!api|_next|_vercel|.*\\..*).*)"],
};
