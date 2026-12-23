import { config } from '../config.js';
import { OfficialCredit } from '../ui/OfficialCredit.js';

export function About() {
  return (
    <>
      <h3>About OpenFumes</h3>
      <p>OpenFumes has no ads, and we don't follow you around. We don't save your searches or your trips. Anyone can copy the data and run their own.</p>
      <ul className="links">
        <li><a href={`${config.apiUrl}/v1/export/reports.ndjson?countries=all`}>Download every report</a> (<a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>)</li>
        {config.sourceUrl && (
          <li><a href={config.sourceUrl}>Source code</a> (<a href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL 3.0 or later</a>)</li>
        )}
        <li>Stations © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></li>
        <li>Truck stops from the chains' own store lists, collected by <a href="https://www.alltheplaces.xyz">All The Places</a> (<a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</a>)</li>
        <li><OfficialCredit /></li>
        <li>In Ontario, prices are checked against the province's <a href="https://data.ontario.ca/dataset/fuels-price-survey-information">Fuels Price Survey</a>. Contains information licensed under the <a href="https://www.ontario.ca/page/open-government-licence-ontario">Open Government Licence – Ontario</a></li>
        <li>Exchange rate from the <a href="https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/">Bank of Canada</a></li>
        <li>Chargers from the US Department of Energy's <a href="https://afdc.energy.gov/stations">Alternative Fuels Data Center</a></li>
      </ul>
    </>
  );
}
