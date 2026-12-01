require("dotenv/config");
const { z } = require("zod");
const optional = z.string().optional().default("");
const schema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1),
  DIRECT_URL: optional,
  CLERK_PUBLISHABLE_KEY: z.string().startsWith("pk_"),
  CLERK_SECRET_KEY: z.string().startsWith("sk_"),
  CLERK_WEBHOOK_SIGNING_SECRET: optional,
  CLOUDINARY_CLOUD_NAME: optional,
  CLOUDINARY_API_KEY: optional,
  CLOUDINARY_API_SECRET: optional,
  SMTP_HOST: optional,
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: optional,
  SMTP_PASS: optional,
  EMAIL_FROM: optional,
  TERMS_URL: optional,
  PRIVACY_URL: optional,
  CONSENT_VERSION: z.string().default("1"),
  ID_HASH_SECRET: z.string().min(32),
  ADMIN_WEB_ORIGINS: z
    .string()
    .default("http://localhost:8081,http://localhost:3000"),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  VAPID_PUBLIC_KEY: optional,
  VAPID_PRIVATE_KEY: optional,
  VAPID_SUBJECT: z.string().default("mailto:soporte@oficiocita.app"),
});
const parsed = schema.safeParse(process.env);
if (!parsed.success)
  throw Error(
    "Configura las variables del servidor: " +
      parsed.error.issues.map((i) => i.path.join(".")).join(", "),
  );
module.exports = { env: parsed.data };
