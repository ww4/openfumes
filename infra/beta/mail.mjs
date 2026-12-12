// Sends email for the admin page: through Postmark when it has a server token, otherwise through Cloudflare Email
// Sending, which only reaches addresses verified in the same account. Postmark tracks neither opens nor clicks here.

const TIMEOUT_MS = 15_000;

export class MailError extends Error {}

/** What Postmark's error codes mean for the person sending */
const POSTMARK_WORDS = {
  10: 'Postmark does not know this server token. Put the right one in place with openfumes-secret POSTMARK_TOKEN',
  300: 'Postmark refused the email as invalid',
  400: 'Postmark does not accept this sender. Its domain must be verified there',
  406: 'Postmark will not send to this address, because an earlier email to it bounced or was marked as spam. You can reactivate it in Postmark under Suppressions',
  412: 'Postmark has not approved the account yet. Until it does, it only sends to addresses on the sender\'s own domain',
};

/** `from` and `replyTo` are { address, name }. Returns the id the service gave the email, or null. */
export function makePostmark({ token, api = 'https://api.postmarkapp.com', stream = 'outbound', fetch: ask = fetch }) {
  return {
    name: 'Postmark',
    async send({ from, to, replyTo, subject, text, html }) {
      const res = await ask(`${api}/email`, {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'application/json', 'content-type': 'application/json', 'x-postmark-server-token': token },
        body: JSON.stringify({
          From: address(from), To: to, ...(replyTo ? { ReplyTo: address(replyTo) } : {}), Subject: subject,
          TextBody: text, ...(html ? { HtmlBody: html } : {}), MessageStream: stream, TrackOpens: false, TrackLinks: 'None',
        }),
      }).catch(() => null);
      const answer = await res?.json().catch(() => null);
      if (!answer) throw new MailError('Postmark did not answer');
      if (answer.ErrorCode !== 0) throw new MailError(POSTMARK_WORDS[answer.ErrorCode] ?? `Postmark: ${answer.Message ?? `error ${answer.ErrorCode}`}`);
      return answer.MessageID ?? null;
    },
  };
}

export function makeCloudflareMail({ account, token, api = 'https://api.cloudflare.com/client/v4', fetch: ask = fetch }) {
  return {
    name: 'Cloudflare',
    async send({ from, to, subject, text, html }) {
      const res = await ask(`${api}/accounts/${account}/email/sending/send`, {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to, subject, text, ...(html ? { html } : {}) }),
      }).catch(() => null);
      const answer = await res?.json().catch(() => null);
      if (!answer?.success) throw new MailError(`Cloudflare: ${answer?.errors?.[0]?.message ?? 'no answer'}`);
      return null;
    },
  };
}

/** "Name <address>", with the name quoted when it needs it */
function address({ address: at, name }) {
  if (!name) return at;
  return `${/^[\w .-]*$/.test(name) ? name : `"${name.replace(/["\\]/g, '\\$&')}"`} <${at}>`;
}

/** The HTML of a message, in a plain page that mail apps show well. Styles are inline because many mail apps drop the rest. */
export function page(subject, body) {
  const title = subject.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:24px 16px;background:#ffffff;color:#14202e;font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto">
${body.replace(/<a href/g, '<a style="color:#0a4a94" href')}
</div>
</body></html>`;
}
