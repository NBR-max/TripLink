// database/run-sql.js
// Small SQL runner for machines without the mysql CLI.
//
// Usage:
//   node database/run-sql.js database/schema.sql
//   node database/run-sql.js database/seed-demo.sql
//   node database/run-sql.js database/migrations/002_per_agency_verification.sql
//
// It reads the same backend/.env credentials the API uses.

const fs = require('fs');
const path = require('path');
const mysql = require('../backend/node_modules/mysql2/promise');
require('../backend/node_modules/dotenv').config({
  path: path.join(__dirname, '..', 'backend', '.env')
});

const file = process.argv[2];

if (!file) {
  console.error('Usage: node database/run-sql.js <file.sql>');
  process.exit(1);
}

const absolute = path.resolve(process.cwd(), file);
if (!fs.existsSync(absolute)) {
  console.error('File not found:', absolute);
  process.exit(1);
}

(async () => {
  const sql = fs.readFileSync(absolute, 'utf8');
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    multipleStatements: true
  });

  console.log('Running', path.relative(process.cwd(), absolute));
  const [result] = await connection.query(sql);

  if (Array.isArray(result)) {
    const selects = result.filter((item) => Array.isArray(item));
    if (selects.length > 0) {
      console.log(selects[selects.length - 1]);
    }
  }

  await connection.end();
  console.log('Done.');
})().catch((error) => {
  console.error('SQL failed:', error.code || '', error.sqlMessage || error.message);
  process.exit(1);
});
