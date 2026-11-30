const { findUser, findUsers } = require("./users.cjs");

function ownerLine(users, document) {
  const owner = findUser(users, document.ownerId);
  return owner ? `${document.title} (owner: ${owner.name})` : `${document.title} (no owner)`;
}

function reviewerNames(users, document) {
  return findUsers(users, document.reviewerIds).map((user) => (user ? user.name : "unknown"));
}

module.exports = { ownerLine, reviewerNames };
