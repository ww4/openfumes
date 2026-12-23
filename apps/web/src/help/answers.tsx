import { CLAIM_PAY_WINDOW_S, EARNING_STATIONS, PASSES_PER_PERIOD, PASS_MIN_DAYS, POINTS_BONUS, POINTS_CHANGE, POINTS_CONFIRM, STALE_S, STALENESS_MULTIPLIER, THROTTLE_S } from '@openfumes/scoring';
import type { ReactNode } from 'react';
import { OfficialCredit } from '../ui/OfficialCredit.js';
import { Out } from '../ui/Out.js';
import { LINKS } from './links.js';

const DAY_S = 86_400;

export interface Answer {
  /** In the page's address, so that other screens can link to it */
  id: string;
  question: string;
  answer: ReactNode;
}

export const ANSWERS: { topic: string; answers: Answer[] }[] = [
  {
    topic: 'Your account',
    answers: [
      {
        id: 'sign-up',
        question: 'Do I need to sign up?',
        answer: (
          <>
            <p>No. The first time you open OpenFumes, it asks whether to make you an account or use the Nostr account you already have.</p>
            <p>If you had to log in before the app opened, that login only controls who can open it. It is not your OpenFumes account.</p>
          </>
        ),
      },
      {
        id: 'backup',
        question: 'How do I back up my account?',
        answer: (
          <>
            <p>Open <a href="#you/account">Account</a> in the You tab, choose <strong>Copy backup key</strong> and save it in a password manager. It starts with nsec1. Anyone who has it can use your account, so keep it private.</p>
            <p>If you don't see that button, a Nostr extension or a signer app holds your key. OpenFumes can't read it there, so make the backup in that extension or app.</p>
          </>
        ),
      },
      {
        id: 'lost',
        question: 'What if I lose my phone or clear my browser?',
        answer: (
          <>
            <p>With your backup key, you get everything back. Open <a href="#you/account">Account</a> in the You tab, choose <strong>Restore from a backup key</strong> and paste it.</p>
            <p>Without it, the account can't be recovered. There is no copy on our side.</p>
          </>
        ),
      },
      {
        id: 'devices',
        question: 'Why are my points missing on another device?',
        answer: (
          <>
            <p>Each browser starts with its own account, and so can the app on your home screen. Copy the backup key on the device that has your points, and restore from it on the other one.</p>
            <p>If both accounts have points, the You tab then offers to move them together.</p>
          </>
        ),
      },
      {
        id: 'android',
        question: 'Is there an Android app?',
        answer: (
          <>
            <p>Yes, OpenFumes is on <Out href={LINKS.zapstore}>Zapstore</Out>, an app store for Android built on Nostr. Search for OpenFumes there. You don't need Zapstore to use OpenFumes: adding this page to your home screen from your browser's menu works too.</p>
            <p>The app opens this same page in your phone's browser, so it usually has the same account as that browser. On a phone without Chrome it opens in a browser tab, with a thin address bar at the top.</p>
          </>
        ),
      },
      {
        id: 'name',
        question: 'Can people see my name instead of a code?',
        answer: <p>The name comes from your Nostr profile, and OpenFumes can't change it yet. If you use the same account in a Nostr app, you can set a name there. <Out href={LINKS.nostr}>Learn about Nostr</Out></p>,
      },
    ],
  },
  {
    topic: 'Privacy',
    answers: [
      {
        id: 'private',
        question: 'Am I private?',
        answer: (
          <>
            <p>Your reports are public and permanent. Each one shows your account, the station and the time. All the reports of one account can be seen together, so they can show where you have been.</p>
            <p>Soon after you send them, our server copies reports, station names and pledges to public Nostr servers that we don't run. That way the prices are not lost if OpenFumes goes offline.</p>
            <p>OpenFumes doesn't ask who you are, and looking at prices puts nothing in public. As with any website, the server can see your internet address. A VPN or Tor hides it.</p>
            <p>You can also <a href="#faq/anonymous">report anonymously</a>.</p>
          </>
        ),
      },
      {
        id: 'tracking',
        question: 'Does OpenFumes track where I go?',
        answer: (
          <>
            <p>No. We don't save your searches or your trips.</p>
            <p>To show prices, the app asks our server for the stations in the area on your screen. Some of the work is done by others: <Out href="https://openfreemap.org/">OpenFreeMap</Out> draws the map, <Out href="https://photon.komoot.io/">Photon</Out> finds places, and <Out href="https://openrouteservice.org/">openrouteservice</Out> plans routes.</p>
          </>
        ),
      },
      {
        id: 'anonymous',
        question: 'How do I report anonymously?',
        answer: (
          <>
            <p>After your reports were accepted on {PASS_MIN_DAYS} different days, the report form has a <strong>Report anonymously</strong> box. You can use it for up to {PASSES_PER_PERIOD} reports a week.</p>
            <p>An anonymous report doesn't show your account and can't be linked to your other reports, so it earns no points or rewards. The time and place can still hint at who sent it, for example at a small station late at night.</p>
          </>
        ),
      },
      {
        id: 'photos',
        question: 'What happens to my photos?',
        answer: <p>They are read on your device and never sent or saved by OpenFumes. Only the prices you check and send are shared. Card numbers on a receipt are not kept.</p>,
      },
      {
        id: 'delete',
        question: 'Can I change or delete a report?',
        answer: <p>A report can't be deleted, because copies of it are kept on other servers. To correct a price, report the right one, and it replaces the old one. At the same station, wait {THROTTLE_S / 60} minutes after your first report.</p>,
      },
    ],
  },
  {
    topic: 'Prices and points',
    answers: [
      {
        id: 'points',
        question: 'How do points work?',
        answer: (
          <>
            <p>For each fuel you report, you get:</p>
            <ul className="bullets">
              <li>{POINTS_CHANGE} points for a new price, and up to {POINTS_CHANGE * STALENESS_MULTIPLIER.stale} when the last one was old or missing</li>
              <li>{POINTS_CONFIRM} points when you report the same price as someone else</li>
              <li>{POINTS_BONUS} more the first time someone else reports the same price as you</li>
            </ul>
            <p>Points and rewards are for up to {EARNING_STATIONS} different places in 24 hours, gas stations and EV chargers together. Prices from more places still show on the map.</p>
            <p>Points show how much you have contributed. They can't be exchanged for money.</p>
          </>
        ),
      },
      {
        id: 'no-points',
        question: 'Why did my report earn no points?',
        answer: (
          <>
            <p>These are the usual reasons:</p>
            <ul className="bullets">
              <li>It is still waiting to send. The You tab shows how many are waiting.</li>
              <li>The price was the same as the one you reported before.</li>
              <li>You reported that fuel at that station less than {THROTTLE_S / 60} minutes earlier.</li>
              <li>The price was far from what fuel costs in that region.</li>
              <li>You had already reported prices at {EARNING_STATIONS} different stations and chargers in the last 24 hours. Points for more of them start again when the first is a day old.</li>
              <li>The station or charger was too far from another one you reported to drive there in the time between. The price still shows on the map.</li>
              <li>You sent it anonymously.</li>
            </ul>
          </>
        ),
      },
      {
        id: 'canada',
        question: 'Does OpenFumes work in Canada?',
        answer: (
          <>
            <p>Yes, in every province and territory. Prices there are in cents a litre, like on the signs, and you type every digit you see. Points, rewards and watch lists work the same way.</p>
            <p>Near the border, OpenFumes compares prices on both sides at the Bank of Canada's daily exchange rate. What you pay can differ a little, because your card or bank uses its own rate.</p>
            <p>Reading prices from a photo works at stations in the United States, and so do the EV chargers.</p>
          </>
        ),
      },
      {
        id: 'official',
        question: 'What are the official prices in Quebec?',
        answer: (
          <>
            <p>Every station in Quebec tells its prices to the Régie de l'énergie, the province's energy regulator, which publishes what each one charged at 7:00 in the morning. OpenFumes shows those prices for regular, premium and diesel, and says that they are official.</p>
            <p>Prices change during the day, so a driver's newer price takes the place of the official one. Reporting there earns points as anywhere else.</p>
            <p><OfficialCredit /> Where it isn't clear which station a price belongs to, we leave it out.</p>
          </>
        ),
      },
      {
        id: 'dashes',
        question: 'Why does a station show dashes?',
        answer: <p>Nobody has reported a price there in the last {STALE_S / DAY_S} days. We show dashes and not an estimate, so every price you see is one that somebody reported, or in Quebec one that the station gave the <a href="#faq/official">province</a>.</p>,
      },
      {
        id: 'station',
        question: 'What if a station is missing or has the wrong name?',
        answer: (
          <>
            <p>If it is only called "Gas station", open it to suggest a name.</p>
            <p>To say what a station has, such as restrooms, showers or room for semi trucks, open it and choose <strong>Add or correct what is here</strong>. It counts once two drivers agree.</p>
            <p>The stations come from OpenStreetMap, which anyone can correct. You can <Out href={LINKS.fixTheMap}>report a missing station or a wrong name there</Out>, and the change reaches OpenFumes when we next update our list.</p>
          </>
        ),
      },
    ],
  },
  {
    topic: 'Rewards',
    answers: [
      {
        id: 'pledges',
        question: 'How do rewards work?',
        answer: (
          <>
            <p>Anyone can pledge a reward for a price at a station. It goes to the first person who reports that price. Rewards are paid in sats, which are small amounts of bitcoin.</p>
            <p>The person who pledged pays you directly. OpenFumes never holds the money, so a pledge is a promise. You can see how often each person has paid before you report.</p>
            <p>Rewards are optional. Everything else works without them.</p>
          </>
        ),
      },
      {
        id: 'watch-lists',
        question: 'What are the bronze coins?',
        answer: (
          <>
            <p>They are small rewards from someone's watch list. A watch list is a set of stations a person keeps an eye on, such as the ones on their commute. They can turn on a reward for it. Then a station on the list that goes a few days without a price gets a small reward, which rises a little each day until someone reports one. In Quebec, an <a href="#faq/official">official price</a> counts too, so these rewards show up only at stations without one.</p>
            <p>These rewards are thank-yous, usually worth a few cents. Pledges are shown with a full gold or grey coin and watch-list rewards with a bronze outline, so you can tell them apart.</p>
            <p>They are paid the same way as pledges, by the person whose list it is, and only for a price of a fuel that goes in a car or truck. Each list has a monthly limit. Once it is reached, that list's rewards leave the map until the next month.</p>
            <p>Make your own lists under <a href="#you/watch">Watch lists</a> in the You tab, or with Watch on any station. Lists stay on your device. If you turn on a reward, the stations on that list become public so that drivers can see them. The list's name stays on your device.</p>
          </>
        ),
      },
      {
        id: 'rewards',
        question: 'Why don\'t I see my reward?',
        answer: (
          <>
            <p>Your rewards are under <a href="#you/history">History</a> in the You tab.</p>
            <p><strong>If it isn't there,</strong> someone else may have reported first, or the pledge was for another fuel. Anonymous reports and your own pledges don't count. Rewards are also for up to {EARNING_STATIONS} different stations and chargers in 24 hours, near enough to each other to drive between.</p>
            <p><strong>If it says it is waiting,</strong> the person who pledged hasn't paid yet. They can only pay while they have OpenFumes open, and unless they chose otherwise it asks them first, so they can check the price. After {CLAIM_PAY_WINDOW_S / DAY_S} days it counts against their record, but they can still pay.</p>
            <p><strong>Check your Lightning address</strong> under <a href="#you/payment">Payment</a>. Nobody can pay you without one, and you can add it after you win. It has to be from a wallet that accepts payments from Nostr. Cash App doesn't. It also has to accept small payments: many rewards are 21 sats or so, and some wallets take nothing that small. When you save an address, OpenFumes asks its wallet and tells you if it won't take them.</p>
          </>
        ),
      },
      {
        id: 'lightning',
        question: 'Where do I get a Lightning address?',
        answer: (
          <>
            <p>From a bitcoin wallet app. It looks like an email address, and people use it to send you bitcoin. Two wallets that work with OpenFumes:</p>
            <ul className="bullets">
              <li><Out href={LINKS.strike}>Strike</Out> is a phone app where a company holds your balance for you.</li>
              <li><Out href={LINKS.albyHub}>Alby Hub</Out> is a wallet you run yourself, and it can also pay rewards.</li>
            </ul>
            <p>There are <Out href={LINKS.lightningAddresses}>more wallets with Lightning addresses</Out>. Not all of them can receive rewards: a wallet has to accept payments from Nostr, and payments as small as 21 sats. OpenFumes is not connected to any of these companies.</p>
          </>
        ),
      },
      {
        id: 'wallet-silent',
        question: 'Why doesn\'t my wallet answer?',
        answer: (
          <>
            <p>OpenFumes asks your wallet to pay over the internet, and some wallets only answer while their app is running on your phone. Open the wallet app, leave it open and try again.</p>
            <p><strong>In Primal on Android,</strong> opening the app is not enough. Go to Settings, then Wallet, turn off <strong>Auto start wallet service</strong> and tap <strong>Start wallet service</strong>. Then try again within 15 minutes, because Primal stops the service when nothing uses it. With auto start on, Primal should wake up by itself, but that doesn't work on every phone.</p>
            <p><strong>Check my wallet</strong> under <a href="#you/payment">Payment</a> shows where it goes wrong, without paying anything. If your wallet still doesn't answer, disconnect it there and connect it again.</p>
          </>
        ),
      },
      {
        id: 'wallet',
        question: 'Which wallet do I need to pledge a reward?',
        answer: (
          <>
            <p>One that supports Nostr Wallet Connect, such as <Out href={LINKS.albyHub}>Alby Hub</Out>. Here are <Out href={LINKS.walletConnect}>more wallets that do</Out>. If your wallet gives you a connection to copy, which starts with <code>nostr+walletconnect://</code>, choose <strong>NWC</strong> in the wallet window and paste it there.</p>
            <p>The connection stays in your browser. It lets OpenFumes pay from your wallet, so it asks your wallet for a monthly spending limit, which you choose, and shows the limit your wallet keeps to. It asks you before every payment. Under <a href="#you/payment">Payment</a> you can let it pay people with a history here without asking, up to an amount a day.</p>
          </>
        ),
      },
    ],
  },
  {
    topic: 'Nostr',
    answers: [
      {
        id: 'nostr',
        question: 'What is Nostr?',
        answer: <p>Nostr is an open network that many apps share, and no single company runs it. OpenFumes uses it to publish prices, so anyone can build on them. You don't need to know Nostr to use OpenFumes, but <Out href={LINKS.nostr}>here is where to learn more</Out>.</p>,
      },
      {
        id: 'nostr-account',
        question: 'Can I use the Nostr account I already have?',
        answer: (
          <>
            <p>Yes. The first time you open OpenFumes, choose <strong>Use my Nostr account</strong> or <strong>Already use Nostr?</strong>. Later, it is under <a href="#you/account">Account</a>. You can use a browser extension, or a signer app such as <Out href={LINKS.signer}>Amber</Out> for Android. Your key stays there.</p>
            <p>Your reports are then public under that account.</p>
          </>
        ),
      },
      {
        id: 'feed',
        question: 'Will OpenFumes post to my Nostr feed?',
        answer: (
          <>
            <p>Only when you ask it to. A report is posted when you check <strong>Also post this to my Nostr feed</strong>. That is off until you turn it on, and then stays on until you turn it off.</p>
            <p>When you are paid a reward, OpenFumes offers to post that too. You see the post first, and it goes out only if you tap <strong>Share on Nostr</strong>.</p>
          </>
        ),
      },
    ],
  },
];
