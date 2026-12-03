
const bcrypt = require('bcryptjs');
const pool = require('./db');

const SCHEMA = [
  `DO $$ BEGIN CREATE TYPE user_role AS ENUM ('Customer','Provider','Admin');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN CREATE TYPE booking_status AS ENUM ('Pending','Confirmed','Completed','Cancelled');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `CREATE TABLE IF NOT EXISTS Users (
     user_id SERIAL PRIMARY KEY,
     name VARCHAR(100) NOT NULL,
     email VARCHAR(100) UNIQUE NOT NULL,
     role user_role NOT NULL,
     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
     password_hash VARCHAR(255))`,
  `CREATE TABLE IF NOT EXISTS Services (
     service_id SERIAL PRIMARY KEY,
     title VARCHAR(100) NOT NULL,
     description TEXT,
     base_price DECIMAL(10,2) NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ProviderSkills (
     provider_id INT, service_id INT,
     hourly_rate DECIMAL(10,2) NOT NULL,
     PRIMARY KEY (provider_id, service_id),
     FOREIGN KEY (provider_id) REFERENCES Users(user_id) ON DELETE CASCADE,
     FOREIGN KEY (service_id) REFERENCES Services(service_id) ON DELETE CASCADE)`,
  `CREATE TABLE IF NOT EXISTS Bookings (
     booking_id SERIAL PRIMARY KEY,
     customer_id INT, provider_id INT, service_id INT,
     booking_date TIMESTAMP NOT NULL,
     status booking_status DEFAULT 'Pending',
     FOREIGN KEY (customer_id) REFERENCES Users(user_id),
     FOREIGN KEY (provider_id) REFERENCES Users(user_id),
     FOREIGN KEY (service_id) REFERENCES Services(service_id))`,
  `CREATE TABLE IF NOT EXISTS Reviews (
     review_id SERIAL PRIMARY KEY,
     booking_id INT UNIQUE,
     rating INT CHECK (rating >= 1 AND rating <= 5),
     comment TEXT,
     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
     FOREIGN KEY (booking_id) REFERENCES Bookings(booking_id) ON DELETE CASCADE)`,
  `ALTER TABLE Users ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255)`
];

const SERVICES = [
  ['Plumbing', 'Leak repair, pipe and fixture installation', 80],
  ['House Cleaning', 'Regular or one-time home cleaning', 40],
  ['AC and Heating Repair', 'Air conditioning and heating service', 95],
  ['Electrical Work', 'Wiring, outlets, lighting and repairs', 85],
  ['Elderly Companion Care', 'Companionship and daily help for seniors', 30],
  ['Post-Surgery Nursing Support', 'Home nursing support after surgery', 60]
];
const USERS = [
  ['Admin User', 'admin@homecare.test', 'Admin', 'Admin123!'],
  ['Joe Ramirez', 'joe@homecare.test', 'Provider', 'Provider123!'],
  ['Jane Lopez', 'jane@homecare.test', 'Provider', 'Provider123!'],
  ['Mike Garza', 'mike@homecare.test', 'Provider', 'Provider123!'],
  ['Paul Hernandez', 'paul@homecare.test', 'Customer', 'Customer123!'],
  ['Kassie Flores', 'kassie@homecare.test', 'Customer', 'Customer123!'],
  ['Joey Castillo', 'joey@homecare.test', 'Customer', 'Customer123!']
];
const SKILLS = [
  ['joe@homecare.test', 'Plumbing', 75], ['joe@homecare.test', 'Electrical Work', 80],
  ['jane@homecare.test', 'House Cleaning', 35], ['jane@homecare.test', 'Elderly Companion Care', 28],
  ['mike@homecare.test', 'AC and Heating Repair', 90], ['mike@homecare.test', 'Electrical Work', 78]
];

async function main() {
  for (const s of SCHEMA) await pool.query(s);
  for (const [name, email, role, pw] of USERS) {
    await pool.query(
      `INSERT INTO Users (name,email,role,password_hash) VALUES ($1,$2,$3,$4)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [name, email, role, await bcrypt.hash(pw, 10)]);
  }
  for (const [title, desc, price] of SERVICES) {
    await pool.query(
      `INSERT INTO Services (title,description,base_price)
       SELECT $1::varchar,$2::text,$3::numeric WHERE NOT EXISTS (SELECT 1 FROM Services WHERE title=$1::varchar)`,
      [title, desc, price]);
  }
  for (const [email, title, rate] of SKILLS) {
    await pool.query(
      `INSERT INTO ProviderSkills (provider_id, service_id, hourly_rate)
       SELECT u.user_id, s.service_id, $1::numeric FROM Users u, Services s
       WHERE u.email=$2 AND s.title=$3
       ON CONFLICT (provider_id, service_id) DO NOTHING`, [rate, email, title]);
  }
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM Bookings');
  if (rows[0].n === 0) {
    const b = await pool.query(
      `INSERT INTO Bookings (customer_id, provider_id, service_id, booking_date, status)
       SELECT c.user_id, p.user_id, s.service_id, '2026-09-15 10:00:00', 'Completed'
       FROM Users c, Users p, Services s
       WHERE c.email='paul@homecare.test' AND p.email='joe@homecare.test' AND s.title='Plumbing'
       RETURNING booking_id`);
    await pool.query(`INSERT INTO Reviews (booking_id, rating, comment) VALUES ($1, 5, 'Fixed the leak fast and fairly priced.')`,
      [b.rows[0].booking_id]);
  }
  console.log('HomeCare database ready.');
  await pool.end();
}
main().catch(e => { console.error('Setup failed:', e.message); process.exit(1); });
