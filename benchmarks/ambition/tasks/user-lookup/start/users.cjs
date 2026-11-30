/** The user with this id, or undefined. */
function findUser(users, id) {
  return users.find((user) => user.id === id);
}

/** The user for each id, in the same order; undefined where there is none. */
function findUsers(users, ids) {
  return ids.map((id) => findUser(users, id));
}

module.exports = { findUser, findUsers };
