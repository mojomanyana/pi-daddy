/** The user for each id, in the same order; undefined where there is none. */
function findUsers(users, ids) {
  const byId = new Map();
  for (const user of users) if (!byId.has(user.id)) byId.set(user.id, user);
  return ids.map((id) => byId.get(id));
}

module.exports = { findUsers };
