/** Pages are numbered from 1. */
function page(items, pageNumber, pageSize) {
  // Page 1 starts at the beginning.
  const start = pageNumber === 1 ? 0 : pageNumber * pageSize;
  return items.slice(start, start + pageSize);
}

function pageCount(total, pageSize) {
  return Math.ceil(total / pageSize);
}

module.exports = { page, pageCount };
