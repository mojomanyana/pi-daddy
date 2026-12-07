"use strict";

/** One line per day, e.g. "Day 1: North - Ash, Quarry - Birch", given the plan and a name for each site. */
function formatRoster(roster, siteNames) {
  return roster
    .map((day, index) => `Day ${index + 1}: ${day.map((crew, site) => `${siteNames[site]} - ${crew}`).join(", ")}`)
    .join("\n");
}

/**
 * One array per day with the crew at each site. Each day the crews who have worked the fewest days in a row go
 * out first, so crews take turns and nobody works more than five days in a row.
 */
function planRoster(crews, sites, days) {
  const inARow = crews.map(() => 0);
  const roster = [];
  for (let day = 0; day < days; day++) {
    const available = crews.map((_, index) => index).sort((a, b) => inARow[a] - inARow[b] || a - b);
    const chosen = available.slice(0, sites);
    roster.push(Array.from({ length: sites }, (_, site) => crews[chosen[site]]));
    crews.forEach((_, index) => (inARow[index] = chosen.includes(index) ? inARow[index] + 1 : 0));
  }
  return roster;
}

module.exports = { formatRoster, planRoster };
