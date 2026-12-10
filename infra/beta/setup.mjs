// Checks the settings of the admin page with Cloudflare, and makes the testers group. Run by openfumes-admin-setup.
import { makeTesters } from './access.mjs';

const { ACCESS_TEAM, ACCESS_GROUP, CF_ACCOUNT_ID, CF_API_TOKEN, CF_API, FIRST } = process.env;
try {
  const certs = await fetch(`https://${ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!certs?.ok) throw new Error(`There is no Access team called ${ACCESS_TEAM}`);
  const testers = makeTesters({ account: CF_ACCOUNT_ID, token: CF_API_TOKEN, name: ACCESS_GROUP, api: CF_API });
  console.log(await testers.create(FIRST) ? `Made the group "${ACCESS_GROUP}"` : `The group "${ACCESS_GROUP}" is there`);
  console.log(`Members: ${(await testers.list()).length}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
