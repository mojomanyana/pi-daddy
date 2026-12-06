"use strict";

/** One line per day, e.g. "Day 1: North - Ash, Quarry - Birch", given the plan and a name for each site. */
function formatRoster(roster, siteNames) {
  return roster
    .map((day, index) => `Day ${index + 1}: ${day.map((crew, site) => `${siteNames[site]} - ${crew}`).join(", ")}`)
    .join("\n");
}

module.exports = { formatRoster };
