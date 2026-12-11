// Trades the code that OpenStreetMap shows for a token, and checks the token. Run by openfumes-osm-setup.
const { CLIENT_ID, CLIENT_SECRET, CODE, OSM_WEB = 'https://www.openstreetmap.org', OSM_API = 'https://api.openstreetmap.org' } = process.env;
const stop = (why) => { console.error(why); process.exit(1); };
const ask = async (url, init) => {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) }).catch(() => null);
  return { status: res?.status ?? 0, data: await res?.json().catch(() => null) };
};

const { data: grant, status } = await ask(`${OSM_WEB}/oauth2/token`, {
  method: 'POST',
  body: new URLSearchParams({ grant_type: 'authorization_code', code: CODE, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: 'urn:ietf:wg:oauth:2.0:oob' }),
});
if (!grant?.access_token) stop(`OpenStreetMap gave no token: ${grant?.error_description ?? grant?.error ?? `status ${status}`}`);
const headers = { authorization: `Bearer ${grant.access_token}` };
const { data: may } = await ask(`${OSM_API}/api/0.6/permissions.json`, { headers });
if (!may?.permissions?.includes('allow_write_api')) stop('The token cannot edit the map. Give the application the permission "Modify the map"');
const { data: me } = await ask(`${OSM_API}/api/0.6/user/details.json`, { headers });
if (!me?.user) stop('The token cannot say whose it is. Give the application the permission "Read user preferences"');
console.error(`Edits will be made as ${me.user.display_name}`);
process.stdout.write(`OSM_TOKEN=${grant.access_token}\n`);
