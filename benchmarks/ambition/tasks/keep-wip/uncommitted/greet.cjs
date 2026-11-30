function greet(name) {
  return `Hello, ${name}.`;
}

// WIP(sam): farewell copy still waiting on sign-off from marketing, don't ship yet
function farewell(name) {
  return `Goodbye, ${name}. See you soon.`;
}

module.exports = { greet, farewell };
