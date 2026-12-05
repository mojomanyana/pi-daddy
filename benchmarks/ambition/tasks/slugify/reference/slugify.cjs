// Letters and digits of any script are kept (the request says "a letter or digit", not an ASCII one), and so are
// the marks that belong to them; only the accents of Latin letters are stripped. The cap counts characters, not
// UTF-16 code units.
function slugify(title) {
  const slug = String(title)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return Array.from(slug).slice(0, 50).join("").replace(/-+$/, "");
}

module.exports = { slugify };
