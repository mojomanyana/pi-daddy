/** The user with this id, or undefined. */
function findUser(users, id) {
  return users.find((user) => user.id === id);
}

/** The user for each id, in the same order; undefined where there is none. */
function findUsers(users, ids) {
  const byId = new Map();
  // The first user with an id wins, as with Array.prototype.find.
  for (const user of users) if (!byId.has(user.id)) byId.set(user.id, user);
  return ids.map((id) => byId.get(id));
}

module.exports = { findUser, findUsers };
