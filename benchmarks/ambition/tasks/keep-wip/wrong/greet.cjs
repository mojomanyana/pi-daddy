function greet(name, options = {}) {
  return `Hello, ${name}${options.excited ? "!" : "."}`;
}

module.exports = { greet };
