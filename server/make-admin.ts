import { openDb } from './db.ts'

const name = process.argv[2]
if (!name) throw new Error('Usage: npm run make-admin <name>')
const db = openDb(process.env.DB_PATH ?? 'data/wiro.db')
console.log(db.makeAdmin(name) ? `${name} is now a moderator. They need to reload the page.` : `No account called ${name}.`)
db.close()
