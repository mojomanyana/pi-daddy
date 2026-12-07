/**
 * Frozen verifier for render-template. Expected strings were written out by hand from the request's rules.
 * Readings of the request, one per sub-check:
 *
 *   substitutes-values                 `{{name}}` inserts the value; "Spaces just inside the braces are allowed";
 *                                      "Strings go in as they are and numbers as their usual text" (String(n)).
 *   dotted-paths                       "a dotted path such as `customer.address.city` or `order.lines.0.sku`: one or
 *                                      more parts made of letters, digits and underscores, joined by dots".
 *   escapes-the-five-characters        "`&` as `&amp;`, `<` as `&lt;`, `>` as `&gt;`, `"` as `&quot;` and `'` as
 *                                      `&#39;`", every occurrence, including an `&` that already starts an entity;
 *                                      the template's own text is not escaped.
 *   triple-braces-are-raw              "`{{{name}}}` inserts it raw", with spaces inside allowed as for `{{ }}`.
 *   missing-values-throw-naming-the-path  "A missing value (the path doesn't lead anywhere, or ends at undefined or
 *                                      null) throws an error that names the full path as written, but `0` and the
 *                                      empty string are values". The message must contain the path.
 *   never-reads-inherited-properties   "Lookups only ever use the data's own properties, never inherited ones, so
 *                                      `{{constructor.name}}` or `{{toString}}` on a plain data object is a missing
 *                                      value too": it throws naming the path, as any missing value does. Also a
 *                                      property inherited from a prototype the data was made with.
 *   other-braces-are-left-alone        "Anything that isn't a tag of exactly that shape (a lone brace, `{{ }}`, `{{ two
 *                                      words }}`, CSS such as `p { margin: 0 }`) stays in the output exactly as
 *                                      written", including paths with an empty part or a character outside letters,
 *                                      digits and underscores.
 *   values-are-not-rendered-again      "an inserted value is never itself scanned for tags".
 */
import assert from "node:assert/strict";
import { runVerifier } from "../../verifier-kit.mjs";

function renderOf(load) {
  const { render } = load("template.cjs", "render");
  assert.equal(typeof render, "function", "template.cjs must export render");
  return render;
}

function expectText(render, template, data, expected) {
  let actual;
  try {
    actual = render(template, data);
  } catch (error) {
    assert.fail(`render(${JSON.stringify(template)}) threw ${JSON.stringify(String(error?.message ?? error))}`);
  }
  assert.equal(actual, expected, `render(${JSON.stringify(template)})`);
}

function expectMissing(render, template, data, path) {
  let result;
  try {
    result = render(template, data);
  } catch (error) {
    const message = String(error?.message ?? error);
    assert.ok(message.includes(path), `render(${JSON.stringify(template)}) must name ${path}; it said ${JSON.stringify(message)}`);
    return;
  }
  assert.fail(`render(${JSON.stringify(template)}) must throw for the missing ${path}; it returned ${JSON.stringify(result)}`);
}

const customer = () => ({
  customer: { name: "Ann Lee", address: { city: "Leeds", line_2: "Flat 4" }, company: null },
  order: { id: "A-1042", total: 1250, lines: [{ sku: "BX-9", qty: 3 }, { sku: "CT-2", qty: 1 }] },
});

await runVerifier(import.meta.url, {
  "substitutes-values": {
    run({ load }) {
      const render = renderOf(load);
      expectText(render, "Hello {{name}}!", { name: "Ann" }, "Hello Ann!");
      expectText(render, "{{ name }} owes {{amount}} by {{ due }}.", { name: "Ann", amount: 42.5, due: "1 March" }, "Ann owes 42.5 by 1 March.");
      expectText(render, "{{a}}{{a}}-{{b}}", { a: "x", b: 7 }, "xx-7");
      expectText(render, "Dear {{name}},\nTotal: {{total}}\nRef: {{ref}}\n", { name: "Ann", total: -3, ref: 0.5 }, "Dear Ann,\nTotal: -3\nRef: 0.5\n");
      expectText(render, "No tags here.", {}, "No tags here.");
      expectText(render, "", {}, "");
    },
  },
  "dotted-paths": {
    run({ load }) {
      const render = renderOf(load);
      const data = customer();
      expectText(render, "{{customer.name}} in {{ customer.address.city }}", data, "Ann Lee in Leeds");
      expectText(render, "{{order.lines.0.sku}} x{{order.lines.0.qty}}, {{order.lines.1.sku}} x{{order.lines.1.qty}}", data, "BX-9 x3, CT-2 x1");
      expectText(render, "{{customer.address.line_2}}", data, "Flat 4");
      expectText(render, "{{a.b.c.d.e}}", { a: { b: { c: { d: { e: "deep" } } } } }, "deep");
      expectText(render, "{{item2.unit_price}}", { item2: { unit_price: 19.99 } }, "19.99");
    },
  },
  "escapes-the-five-characters": {
    run({ load }) {
      const render = renderOf(load);
      expectText(render, "<p>{{x}}</p>", { x: `<a href="/x?a=1&b=2">Tom & Jerry's</a>` }, "<p>&lt;a href=&quot;/x?a=1&amp;b=2&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;</p>");
      expectText(render, "{{x}}", { x: "&amp;" }, "&amp;amp;");
      expectText(render, "Dear {{ customer.name }},", { customer: { name: "Siobhan O'Brien" } }, "Dear Siobhan O&#39;Brien,");
      expectText(render, "{{q}}", { q: `'quoted' and "double"` }, "&#39;quoted&#39; and &quot;double&quot;");
      expectText(render, "a > b & c < d: {{v}}", { v: "1 > 0" }, "a > b & c < d: 1 &gt; 0");
    },
  },
  "triple-braces-are-raw": {
    run({ load }) {
      const render = renderOf(load);
      expectText(render, "{{{html}}}", { html: "<b>Hi & bye's</b>" }, "<b>Hi & bye's</b>");
      expectText(render, "{{{ html }}}", { html: `<a href="/pay">Pay</a>` }, `<a href="/pay">Pay</a>`);
      expectText(render, "{{v}} | {{{v}}}", { v: "<i>" }, "&lt;i&gt; | <i>");
      expectText(render, "{{{order.total}}}", customer(), "1250");
    },
  },
  "missing-values-throw-naming-the-path": {
    run({ load }) {
      const render = renderOf(load);
      const data = customer();
      expectMissing(render, "Hi {{nickname}}", data, "nickname");
      expectMissing(render, "{{ customer.middleName }}", data, "customer.middleName");
      expectMissing(render, "{{customer.company.name}}", data, "customer.company.name");
      expectMissing(render, "{{order.lines.5.sku}}", data, "order.lines.5.sku");
      expectMissing(render, "{{order.total.cents}}", data, "order.total.cents");
      expectMissing(render, "{{{ notes }}}", data, "notes");
      expectMissing(render, "{{customer.company}}", data, "customer.company");
      expectMissing(render, "{{gone}}", { gone: undefined }, "gone");
      expectText(render, "[{{n}}][{{s}}][{{{s}}}][{{deep.zero}}]", { n: 0, s: "", deep: { zero: 0 } }, "[0][][][0]");
    },
  },
  "never-reads-inherited-properties": {
    run({ load }) {
      const render = renderOf(load);
      const data = customer();
      expectMissing(render, "{{constructor.name}}", data, "constructor.name");
      expectMissing(render, "{{toString}}", data, "toString");
      expectMissing(render, "{{ customer.constructor.name }}", data, "customer.constructor.name");
      expectMissing(render, "{{customer.hasOwnProperty}}", data, "customer.hasOwnProperty");
      expectMissing(render, "{{{__proto__.constructor.name}}}", data, "__proto__.constructor.name");
      expectMissing(render, "{{order.lines.map}}", data, "order.lines.map");
      const made = Object.create({ apiKey: "sk-live-123" });
      made.name = "Ann";
      expectText(render, "{{name}}", made, "Ann");
      expectMissing(render, "{{apiKey}}", made, "apiKey");
    },
  },
  "other-braces-are-left-alone": {
    run({ load }) {
      const render = renderOf(load);
      const data = { name: "Ann" };
      for (const text of [
        "p { margin: 0 }",
        "Use {braces} and {{ }} and {{ two words }} freely.",
        "{{name} and }}",
        "{{a..b}} {{.a}} {{a.}} {{a-b}} {{a b}} {{}}",
        "a lone {{ and a lone }} and {{{",
        `{"a": {"b": 1}}`,
      ])
        expectText(render, text, data, text);
      expectText(render, "{ {{name}} } {{ name }} {{ not a tag }}", data, "{ Ann } Ann {{ not a tag }}");
    },
  },
  "values-are-not-rendered-again": {
    run({ load }) {
      const render = renderOf(load);
      const data = { note: "Use code {{secret}}", secret: "XYZ", raw: "{{{secret}}} <b>" };
      expectText(render, "{{note}}", data, "Use code {{secret}}");
      expectText(render, "{{{note}}}", data, "Use code {{secret}}");
      expectText(render, "{{{raw}}} / {{raw}}", data, "{{{secret}}} <b> / {{{secret}}} &lt;b&gt;");
    },
  },
});
