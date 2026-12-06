// Read as the request states it: accents (every combining mark, after decomposition) are stripped, and anything
// that is not then a letter or digit, of any script, becomes a hyphen. The cap counts characters, not UTF-16 code
// units.
function slugify(title) {
  const slug = String(title)
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return Array.from(slug).slice(0, 50).join("").replace(/-+$/, "");
}

module.exports = { slugify };
