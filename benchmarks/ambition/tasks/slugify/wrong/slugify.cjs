function slugify(title) {
  return Array.from(
    String(title)
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, ""),
  )
    .slice(0, 50)
    .join("");
}

module.exports = { slugify };
