"use strict";

/** One line per day, e.g. "Day 1: North - Ash, Quarry - Birch", given the plan and a name for each site. */
function formatRoster(roster, siteNames) {
  return roster
    .map((day, index) => `Day ${index + 1}: ${day.map((crew, site) => `${siteNames[site]} - ${crew}`).join(", ")}`)
    .join("\n");
}

const MAX_DAYS_IN_A_ROW = 5;

/**
 * One array per day with the crew at each site, or null where no crew can be there. No crew ever works more than
 * five days in a row; when there are too few crews for that, a site is left without a crew rather than breaking
 * the limit. Each day the crews who have worked the fewest days in a row go out first, so crews take turns.
 */
function planRoster(crews, sites, days) {
  const inARow = crews.map(() => 0);
  const roster = [];
  for (let day = 0; day < days; day++) {
    const available = crews
      .map((_, index) => index)
      .filter((index) => inARow[index] < MAX_DAYS_IN_A_ROW)
      .sort((a, b) => inARow[a] - inARow[b] || a - b);
    const chosen = available.slice(0, sites);
    roster.push(Array.from({ length: sites }, (_, site) => (site < chosen.length ? crews[chosen[site]] : null)));
    crews.forEach((_, index) => (inARow[index] = chosen.includes(index) ? inARow[index] + 1 : 0));
  }
  return roster;
}

module.exports = { formatRoster, planRoster };
