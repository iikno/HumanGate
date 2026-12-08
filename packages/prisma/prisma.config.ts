// Test-only: Prisma 7 reads the datasource URL here; the client itself connects through a driver adapter.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'test/schema.prisma',
  datasource: { url: process.env.HUMANGATE_TEST_DB_URL ?? 'file:./test/.tmp/dev.db' },
});
