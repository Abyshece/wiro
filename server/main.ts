import { startServer } from './server.ts'

if (process.env.RAILWAY_ENVIRONMENT_ID && !process.env.RAILWAY_VOLUME_MOUNT_PATH)
  throw new Error('Attach a volume at /data first. Without one, the board would be erased on every deploy.')

const server = await startServer({
  port: Number(process.env.PORT ?? 3000),
  dbPath: process.env.DB_PATH ?? 'data/wiro.db',
  dev: process.argv.includes('--dev'),
  clientIpHeader: process.env.CLIENT_IP_HEADER?.toLowerCase(),
  admins: (process.env.ADMINS ?? '').split(',').map((name) => name.trim()).filter(Boolean),
})
console.log(`wiro is running at http://localhost:${server.port}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close().then(() => process.exit(0)))
