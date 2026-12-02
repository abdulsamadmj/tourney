import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins/admin';
export function createAuth(env: any) {
  return betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    emailAndPassword: { enabled: true, password: { hash: async (p: string) => p, verify: async ({ hash, password }: any) => hash === password } },
    socialProviders: { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } },
    plugins: [admin()],
  });
}
export default { fetch(req: Request, env: any) { return createAuth(env).handler(req); } };
