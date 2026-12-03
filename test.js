const app = require('./server');
const pool = require('./db');

const results = [];

function cookieJar() {
  let cookie = '';

  return async (base, method, path, body = {}) => {

    const headers = {};

    if (cookie) {
      headers.cookie = cookie;
    }

    if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(base + path, {
      method,
      headers,
      body: ['POST', 'PUT', 'DELETE'].includes(method)
        ? JSON.stringify(body)
        : undefined
    });

    const cookies = res.headers.getSetCookie
      ? res.headers.getSetCookie()
      : [];

    if (cookies.length) {
      cookie = cookies.map(c => c.split(';')[0]).join('; ');
    }

    let data = null;

    try {
      data = await res.json();
    } catch {}

    return {
      status: res.status,
      data
    };
  };
}

const check = (name, condition) => {
  results.push(condition);
  console.log((condition ? 'PASS ' : 'FAIL ') + name);
};

const db = async (sql, params = []) =>
  (await pool.query(sql, params)).rows;


(async () => {

  const server = app.listen(0);
  const base = 'http://127.0.0.1:' + server.address().port;

  const call = (c, method, path, body) =>
    c(base, method, path, body);

  const login = async (email, password) => {
    const c = cookieJar();
    await c(base, 'POST', '/login', { email, password });
    return c;
  };


  const anon = cookieJar();


  let r = await call(anon, 'GET', '/services');

  check(
    'Retrieve service catalog',
    Array.isArray(r.data) &&
    r.data.some(x => x.title === 'Plumbing')
  );


  const plumbing = (
    await db("SELECT service_id FROM Services WHERE title='Plumbing'")
  )[0].service_id;


  r = await call(
    anon,
    'GET',
    `/services/${plumbing}/providers`
  );

  check(
    'Retrieve providers by service',
    r.data[0].name === 'Joe Ramirez'
  );


  const joe = (
    await db("SELECT user_id FROM Users WHERE email='joe@homecare.test'")
  )[0].user_id;


  r = await call(
    anon,
    'GET',
    `/providers/${joe}`
  );

  check(
    'Retrieve provider details',
    r.data.skills.length > 0
  );


  const customer = await login(
    'paul@homecare.test',
    'Customer123!'
  );


  const mike = (
    await db("SELECT user_id FROM Users WHERE email='mike@homecare.test'")
  )[0].user_id;


  const ac = (
    await db("SELECT service_id FROM Services WHERE title='AC and Heating Repair'")
  )[0].service_id;


  const future = new Date(
    Date.now() + 86400000
  ).toISOString();


  r = await call(
    customer,
    'POST',
    '/bookings',
    {
      provider_id: mike,
      service_id: ac,
      booking_date: future
    }
  );

  const booking = r.data.booking_id;


  check(
    'Insert booking',
    r.data.ok === true
  );


  const provider = await login(
    'mike@homecare.test',
    'Provider123!'
  );


  r = await call(
    provider,
    'PUT',
    `/bookings/${booking}/status`,
    {
      status: 'Confirmed'
    }
  );


  check(
    'Update booking status',
    r.data.ok === true
  );


  r = await call(
    provider,
    'POST',
    '/my/skills',
    {
      service_id: ac,
      hourly_rate: 92
    }
  );


  const rate = (
    await db(
      'SELECT hourly_rate FROM ProviderSkills WHERE provider_id=$1 AND service_id=$2',
      [mike, ac]
    )
  )[0].hourly_rate;


  check(
    'Update provider hourly rate',
    Number(rate) === 92
  );


r = await call(
  provider,
  'DELETE',
  `/my/skills/${ac}`
);

const deleted = await db(
  'SELECT * FROM ProviderSkills WHERE provider_id=$1 AND service_id=$2',
  [mike, ac]
);

check(
  'Delete provider skill',
  r.status === 200 && deleted.length === 0
);


  r = await call(
    cookieJar(),
    'POST',
    '/login',
    {
      email: 'paul@homecare.test',
      password: 'wrong'
    }
  );


  check(
    'Reject incorrect login',
    r.status === 401
  );


  await pool.query(
    'DELETE FROM Bookings WHERE booking_id=$1',
    [booking]
  );


  await pool.query(
    `INSERT INTO ProviderSkills (provider_id, service_id, hourly_rate)
     VALUES ($1, $2, 90)
     ON CONFLICT (provider_id, service_id)
     DO UPDATE SET hourly_rate=90`,
    [mike, ac]
  );


  server.close();
  await pool.end();


  const passed = results.filter(Boolean).length;

  console.log(`\n${passed}/${results.length} tests passed`);

  process.exit(
    passed === results.length ? 0 : 1
  );

})();