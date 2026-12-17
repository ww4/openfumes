# Reviewing the photos testers send

During the beta, when the app reads a pump or sign photo badly, it asks the tester whether to send that photo. The beta
service keeps what they send in `/var/lib/openfumes-photos` for 90 days, with what the app read and any prices the
tester typed instead. No place, time, account or station goes with a photo, and the photos are not in the copies sent
to Cloudflare.

This is how those photos make the reader better, in a loop:

1. **Wait for a batch.** The admin page counts the photos not yet reviewed. At 10, or at 3 once the oldest has waited
   60 days, it emails the owner once: "10 photos are ready for the reader". It emails again only for the next batch.
2. **Download.** "Download for review" on the admin page gives a dated zip file: the photos and `photos.jsonl`, one line
   for each. The download marks them reviewed, and the count starts again from zero.
3. **Label.** For each photo, write the right prices in `<id>.json`, such as `{"regular": 3099, "diesel": 4799}`.
   Where the tester typed over a price, that is the right one for that fuel; look at the photo for the rest. Leave out
   a fuel that cannot be read by eye either.
4. **Measure.** Run the reader on the batch, and on every earlier batch still kept, before changing anything:

   ```sh
   cd apps/web
   SCAN_DIR=<batch folder> BENCH_OUT=before.tsv DUMP=1 LOG=text.log npx vitest run src/scan/bench.test.ts
   ```

   `text.log` has the text the reader found in each photo, which usually shows why a price was missed: a digit not
   seen, or a price matched to the wrong grade.
5. **Fix the reader** in `apps/web/src/scan`, and run the bench again until the batch reads better and nothing that
   read right before reads wrong now. A price left out is better than a wrong one.
6. **Keep each lesson without the photo.** For every misread that was fixed, add a test to `pump.test.ts` or
   `sign.test.ts` made from the text the reader found, with its positions, and the right prices. These tests hold no
   picture, so they stay in this repository for good, while the photos are deleted 90 days after they were sent.
7. **Delete the photos** that are 90 days old wherever they were copied for review, then wait for the next batch.

The photos are private: they can show cars, people and places. They never go in this repository or in an issue.
