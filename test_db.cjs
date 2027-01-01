const { Pool } = require('pg');
const pool = new Pool({
  connectionString:
    'postgresql://postgres:postgres@localhost:5432/ecommerce_saas_dev?schema=public',
});
pool.query('SELECT 1 as test', (err, res) => {
  if (err) {
    console.log('ERROR:', err.code, err.message);
  } else {
    console.log('RESULT:', res.rows[0]);
  }
  pool.end();
});
