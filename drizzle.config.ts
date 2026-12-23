import { defineConfig } from 'drizzle-kit';
export default defineConfig({ dialect: 'sqlite', schema: './src/features/sokcho/db/schema.ts', out: './migrations' });
