import { startServer } from './server.ts'

const server = await startServer({
  port: Number(process.env.PORT ?? 3000),
  dbPath: process.env.DB_PATH ?? 'data/wiro.db',
  dev: process.argv.includes('--dev'),
  trustProxy: process.env.TRUST_PROXY === '1',
})
console.log(`wiro is running at http://localhost:${server.port}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close().then(() => process.exit(0)))
