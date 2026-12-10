/** A page someone gave as evidence. It names the site, because anyone can give any link. */
export function Evidence({ url }: { url: string }) {
  return (
    <p>
      <a href={url} target="_blank" rel="noopener noreferrer nofollow ugc">Check it on {new URL(url).hostname.replace(/^www\./, '')}</a>
    </p>
  );
}
