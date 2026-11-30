/** Pages are numbered from 1. */
function page(items, pageNumber, pageSize) {
  const start = pageNumber * pageSize;
  return items.slice(start, start + pageSize);
}

function pageCount(total, pageSize) {
  return Math.ceil(total / pageSize);
}

module.exports = { page, pageCount };
