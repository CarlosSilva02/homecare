const bcrypt = require('bcryptjs');
const pool = require('./db');

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const TRANSITIONS = { Pending: ['Confirmed', 'Cancelled'], Confirmed: ['Completed', 'Cancelled'] };
const q = async (sql, params = []) => (await pool.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0] || null;
const isId = v => /^\d+$/.test(String(v));


function validateRequest(operation, f) {
  const errors = [];
  if (operation === 'create_user') {
    if (!(f.name || '').trim()) errors.push('Name is required.');
    if (!EMAIL_RE.test(f.email || '')) errors.push('Enter a valid email address.');
    if (!['Customer', 'Provider'].includes(f.role)) errors.push('Role must be Customer or Provider.');
    if ((f.password || '').length < 8) errors.push('Password must be at least 8 characters.');
  } else if (operation === 'save_skill' || operation === 'save_service') {
    const price = Number(operation === 'save_skill' ? f.hourly_rate : f.base_price);
    if (!Number.isFinite(price) || price <= 0) errors.push('Price must be a number greater than 0.');
    if (operation === 'save_service' && !(f.title || '').trim()) errors.push('Service title is required.');
    if (operation === 'save_skill' && !isId(f.service_id)) errors.push('Choose a service.');
  } else if (operation === 'create_booking') {
    if (!isId(f.provider_id) || !isId(f.service_id)) errors.push('Invalid provider or service.');
    const when = new Date(f.booking_date);
    if (!f.booking_date || isNaN(when)) errors.push('Enter a valid date and time.');
    else if (when <= new Date()) errors.push('Booking date must be in the future.');
  } else if (operation === 'create_review') {
    if (!isId(f.rating) || Number(f.rating) < 1 || Number(f.rating) > 5) errors.push('Rating must be between 1 and 5.');
  }
  return errors;
}


async function createUser(name, email, role, password) {
  const errors = validateRequest('create_user', { name, email, role, password });
  if (errors.length) return { errors };
  if (await one('SELECT user_id FROM Users WHERE email=$1', [email])) return { errors: ['That email is already registered.'] };
  const row = await one(
    'INSERT INTO Users (name,email,role,password_hash) VALUES ($1,$2,$3,$4) RETURNING user_id',
    [name.trim(), email, role, await bcrypt.hash(password, 10)]);
  return { user_id: row.user_id, errors: [] };
}
async function checkUserRole(userId, roles) {
  const row = await one('SELECT role FROM Users WHERE user_id=$1', [userId]);
  return !!row && roles.includes(row.role);
}
const getUserProfile = userId =>
  one('SELECT user_id,name,email,role,created_at FROM Users WHERE user_id=$1', [userId]);

function getServiceList(search = '') {
  if (search) {
    return q(`SELECT service_id,title,description,base_price FROM Services
              WHERE title ILIKE $1 OR description ILIKE $1 ORDER BY title`, [`%${search}%`]);
  }
  return q('SELECT service_id,title,description,base_price FROM Services ORDER BY title');
}
function findProvidersByService(serviceId, order = 'rate') {
  const orderSql = order === 'name' ? 'u.name' : 'ps.hourly_rate';
  return q(`SELECT u.user_id, u.name, ps.hourly_rate,
                   ROUND(AVG(r.rating),1) AS avg_rating, COUNT(r.review_id)::int AS review_count
            FROM ProviderSkills ps
            JOIN Users u ON u.user_id = ps.provider_id AND u.role='Provider'
            LEFT JOIN Bookings b ON b.provider_id = u.user_id
            LEFT JOIN Reviews r ON r.booking_id = b.booking_id
            WHERE ps.service_id=$1
            GROUP BY u.user_id,u.name,ps.hourly_rate ORDER BY ${orderSql}`, [serviceId]);
}
const getProviderServices = providerId =>
  q(`SELECT s.service_id, s.title, s.base_price, ps.hourly_rate FROM ProviderSkills ps
     JOIN Services s ON s.service_id=ps.service_id WHERE ps.provider_id=$1 ORDER BY s.title`, [providerId]);


async function saveProviderSkill(providerId, serviceId, hourlyRate) {
  const errors = validateRequest('save_skill', { service_id: serviceId, hourly_rate: hourlyRate });
  if (errors.length) return errors;
  if (!(await checkUserRole(providerId, ['Provider']))) return ['Only providers can manage skills.'];
  if (!(await one('SELECT 1 FROM Services WHERE service_id=$1', [serviceId]))) return ['That service does not exist.'];
  await q(`INSERT INTO ProviderSkills (provider_id,service_id,hourly_rate) VALUES ($1,$2,$3)
           ON CONFLICT (provider_id,service_id) DO UPDATE SET hourly_rate=EXCLUDED.hourly_rate`,
          [providerId, serviceId, hourlyRate]);
  return [];
}
async function removeProviderSkill(providerId, serviceId) {
  await q(
    'DELETE FROM ProviderSkills WHERE provider_id=$1 AND service_id=$2',
    [providerId, serviceId]
  );

  return [];
}
async function saveService(adminId, title, description, basePrice, serviceId) {
  if (!(await checkUserRole(adminId, ['Admin']))) return { errors: ['Only administrators can edit the catalog.'] };
  const errors = validateRequest('save_service', { title, base_price: basePrice });
  if (errors.length) return { errors };
  if (serviceId) {
    await q('UPDATE Services SET title=$1,description=$2,base_price=$3 WHERE service_id=$4',
            [title, description, basePrice, serviceId]);
    return { service_id: serviceId, errors: [] };
  }
  const row = await one('INSERT INTO Services (title,description,base_price) VALUES ($1,$2,$3) RETURNING service_id',
                        [title, description, basePrice]);
  return { service_id: row.service_id, errors: [] };
}
async function deleteService(adminId, serviceId) {
  if (!(await checkUserRole(adminId, ['Admin']))) return ['Only administrators can edit the catalog.'];
  try { await q('DELETE FROM Services WHERE service_id=$1', [serviceId]); }
  catch (e) { if (e.code === '23503') return ['This service has bookings and cannot be deleted.']; throw e; }
  return [];
}


async function createBooking(customerId, providerId, serviceId, bookingDate) {
  const errors = validateRequest('create_booking', { provider_id: providerId, service_id: serviceId, booking_date: bookingDate });
  if (errors.length) return { errors };
  if (!(await checkUserRole(customerId, ['Customer']))) return { errors: ['Only customers can request bookings.'] };
  if (!(await one('SELECT 1 FROM ProviderSkills WHERE provider_id=$1 AND service_id=$2', [providerId, serviceId])))
    return { errors: ['That provider does not offer the selected service.'] };
  const row = await one(
    `INSERT INTO Bookings (customer_id,provider_id,service_id,booking_date,status)
     VALUES ($1,$2,$3,$4,'Pending') RETURNING booking_id`, [customerId, providerId, serviceId, bookingDate]);
  return { booking_id: row.booking_id, status: 'Pending', errors: [] };
}
function getBookingsForUser(userId, role) {
  const col = role === 'Provider' ? 'b.provider_id' : 'b.customer_id';
  return q(`SELECT b.booking_id, b.booking_date, b.status, c.name AS customer, p.name AS provider,
                   s.title AS service, ps.hourly_rate, r.review_id, r.rating
            FROM Bookings b
            JOIN Users c ON c.user_id=b.customer_id
            JOIN Users p ON p.user_id=b.provider_id
            JOIN Services s ON s.service_id=b.service_id
            LEFT JOIN ProviderSkills ps ON ps.provider_id=b.provider_id AND ps.service_id=b.service_id
            LEFT JOIN Reviews r ON r.booking_id=b.booking_id
            WHERE ${col}=$1 ORDER BY b.booking_date DESC`, [userId]);
}
async function updateBookingStatus(bookingId, actingUserId, requested) {
  const b = await one('SELECT * FROM Bookings WHERE booking_id=$1', [bookingId]);
  if (!b) return { error: 'Booking not found.' };
  const isProvider = b.provider_id === actingUserId, isCustomer = b.customer_id === actingUserId;
  if (!isProvider && !isCustomer) return { error: 'You are not part of this booking.' };
  if (!(TRANSITIONS[b.status] || []).includes(requested)) return { error: `A ${b.status} booking cannot become ${requested}.` };
  if (['Confirmed', 'Completed'].includes(requested) && !isProvider) return { error: 'Only the provider can confirm or complete a booking.' };
  await q('UPDATE Bookings SET status=$1 WHERE booking_id=$2', [requested, bookingId]);
  return { status: requested };
}


async function createReview(customerId, bookingId, rating, comment) {
  const errors = validateRequest('create_review', { rating });
  if (errors.length) return { errors };
  const b = await one('SELECT * FROM Bookings WHERE booking_id=$1 AND customer_id=$2', [bookingId, customerId]);
  if (!b) return { errors: ['That booking does not belong to you.'] };
  if (b.status !== 'Completed') return { errors: ['You can only review a completed booking.'] };
  if (await one('SELECT 1 FROM Reviews WHERE booking_id=$1', [bookingId])) return { errors: ['This booking already has a review.'] };
  const row = await one('INSERT INTO Reviews (booking_id,rating,comment) VALUES ($1,$2,$3) RETURNING review_id',
                        [bookingId, Number(rating), comment || '']);
  return { review_id: row.review_id, errors: [] };
}
const getProviderReviews = providerId =>
  q(`SELECT r.rating, r.comment, r.created_at, c.name AS customer, s.title AS service
     FROM Reviews r JOIN Bookings b ON b.booking_id=r.booking_id
     JOIN Users c ON c.user_id=b.customer_id JOIN Services s ON s.service_id=b.service_id
     WHERE b.provider_id=$1 ORDER BY r.created_at DESC`, [providerId]);

async function getProviderSummary(providerId) {
  const counts = await q('SELECT status::text AS status, COUNT(*)::int AS n FROM Bookings WHERE provider_id=$1 GROUP BY status', [providerId]);
  const avg = await one(`SELECT ROUND(AVG(r.rating),1) AS avg_rating, COUNT(*)::int AS n FROM Reviews r
                         JOIN Bookings b ON b.booking_id=r.booking_id WHERE b.provider_id=$1`, [providerId]);
  return { counts: Object.fromEntries(counts.map(c => [c.status, c.n])), avg_rating: avg.avg_rating, reviews: avg.n };
}

module.exports = { validateRequest, createUser, checkUserRole, getUserProfile, getServiceList, findProvidersByService,
  getProviderServices, saveProviderSkill, removeProviderSkill, saveService, deleteService, createBooking,
  getBookingsForUser, updateBookingStatus, createReview, getProviderReviews, getProviderSummary, one, q };
