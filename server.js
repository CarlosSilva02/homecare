require('dotenv').config();
const express = require('express');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const core = require('./core');

const app = express();
app.set('trust proxy', 1); 
app.use(express.json());
app.use(express.static('public'));
app.use(session({
  secret: process.env.SESSION_SECRET || 'change-me-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 1000 * 60 * 60 * 8 }
}));


app.use((req, res, next) => {
  if (['POST', 'PUT', 'DELETE'].includes(req.method) && !req.is('application/json'))
    return res.status(415).json({ ok: false, error: 'JSON requests only.' });
  next();
});

const wrap = fn => (req, res) => fn(req, res).catch(e => {
  console.error(e);
  res.status(500).json({ ok: false, error: 'Server error. Please try again.' });
});
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.session.user) return res.status(401).json({ ok: false, error: 'Please log in first.' });
    if (roles.length && !roles.includes(req.session.user.role))
      return res.status(403).json({ ok: false, error: 'You do not have permission to do that.' });
    next();
  };
}
const me = req => req.session.user.user_id;
const fail = (res, errors, code = 400) => res.status(code).json({ ok: false, error: [].concat(errors).join(' ') });


app.post('/register', wrap(async (req, res) => {
  const { name, email, password, role } = req.body;
  const r = await core.createUser(name || '', (email || '').trim().toLowerCase(), role || 'Customer', password || '');
  if (r.errors.length) return fail(res, r.errors);
  const user = await core.getUserProfile(r.user_id);
  req.session.user = { user_id: user.user_id, role: user.role, name: user.name };
  res.json({ ok: true, user: req.session.user });
}));
app.post('/login', wrap(async (req, res) => {
  const { email, password } = req.body;
  const user = await core.one('SELECT * FROM Users WHERE email=$1', [(email || '').trim().toLowerCase()]);
  const good = user && user.password_hash && await bcrypt.compare(password || '', user.password_hash);
  if (!good) return fail(res, 'Incorrect email or password.', 401);
  req.session.user = { user_id: user.user_id, role: user.role, name: user.name };
  res.json({ ok: true, user: req.session.user });
}));
app.post('/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));
app.get('/me', (req, res) => {
  if (!req.session.user) return res.status(401).json({ ok: false, error: 'Not logged in' });
  res.json({ ok: true, user: req.session.user });
});


app.get('/services', wrap(async (req, res) => res.json(await core.getServiceList((req.query.q || '').trim()))));
app.get('/services/:id/providers', wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return fail(res, 'Invalid service.');
  res.json(await core.findProvidersByService(req.params.id, req.query.order === 'name' ? 'name' : 'rate'));
}));
app.get('/providers/:id', wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return fail(res, 'Invalid provider.', 404);
  const p = await core.one(`SELECT user_id,name FROM Users WHERE user_id=$1 AND role='Provider'`, [req.params.id]);
  if (!p) return fail(res, 'Provider not found.', 404);
  res.json({ provider: p, skills: await core.getProviderServices(p.user_id),
             reviews: await core.getProviderReviews(p.user_id), summary: await core.getProviderSummary(p.user_id) });
}));


app.post('/bookings', requireRole('Customer'), wrap(async (req, res) => {
  const { provider_id, service_id, booking_date } = req.body;
  const r = await core.createBooking(me(req), provider_id, service_id, booking_date);
  if (r.errors.length) return fail(res, r.errors);
  res.json({ ok: true, booking_id: r.booking_id, status: r.status });
}));
app.get('/my/bookings', requireRole('Customer', 'Provider'), wrap(async (req, res) =>
  res.json(await core.getBookingsForUser(me(req), req.session.user.role))));
app.put('/bookings/:id/status', requireRole('Customer', 'Provider'), wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return fail(res, 'Invalid booking.');
  const r = await core.updateBookingStatus(Number(req.params.id), me(req), req.body.status);
  if (r.error) return fail(res, r.error);
  res.json({ ok: true, status: r.status });
}));
app.get('/my/bookings/:id', requireRole('Customer'), wrap(async (req, res) => {
  const b = (await core.getBookingsForUser(me(req), 'Customer')).find(x => String(x.booking_id) === req.params.id);
  if (!b) return fail(res, 'Booking not found.', 404);
  res.json(b);
}));
app.post('/reviews', requireRole('Customer'), wrap(async (req, res) => {
  const r = await core.createReview(me(req), req.body.booking_id, req.body.rating, (req.body.comment || '').trim());
  if (r.errors.length) return fail(res, r.errors);
  res.json({ ok: true, review_id: r.review_id });
}));


app.get('/my/summary', requireRole('Provider'), wrap(async (req, res) => res.json({
  summary: await core.getProviderSummary(me(req)), skills: await core.getProviderServices(me(req)) })));
app.get('/my/skills', requireRole('Provider'), wrap(async (req, res) => res.json(await core.getProviderServices(me(req)))));
app.post('/my/skills', requireRole('Provider'), wrap(async (req, res) => {
  const errors = await core.saveProviderSkill(me(req), req.body.service_id, req.body.hourly_rate);
  if (errors.length) return fail(res, errors);
  res.json({ ok: true });
}));
app.delete('/my/skills/:serviceId', requireRole('Provider'), wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.serviceId)) return fail(res, 'Invalid service.');
  await core.removeProviderSkill(me(req), req.params.serviceId);
  res.json({ ok: true });
}));


app.post('/admin/services', requireRole('Admin'), wrap(async (req, res) => {
  const { service_id, title, description, base_price } = req.body;
  const r = await core.saveService(me(req), (title || '').trim(), (description || '').trim(), base_price, service_id || null);
  if (r.errors.length) return fail(res, r.errors);
  res.json({ ok: true, service_id: r.service_id });
}));
app.delete('/admin/services/:id', requireRole('Admin'), wrap(async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return fail(res, 'Invalid service.');
  const errors = await core.deleteService(me(req), req.params.id);
  if (errors.length) return fail(res, errors);
  res.json({ ok: true });
}));

app.use((req, res) => res.status(404).json({ ok: false, error: 'Not found' }));

module.exports = app;
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, '0.0.0.0', () => console.log(`HomeCare running on port ${PORT}`));
}
