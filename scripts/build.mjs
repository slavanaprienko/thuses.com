// Build the static archive: mirror/ (raw WordPress pages) -> dist/.
// Keeps every URL, renders QuickLaTeX formulas with KaTeX from their LaTeX
// source (alt text), strips WordPress scripts and forms, adds an archive note.
import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import katex from "katex";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ROOT, "mirror");
const OUT = path.join(ROOT, "dist");

// Account pages have no meaning without WordPress; they redirect home.
const DROP = ["account", "login", "logout", "my-account", "password-reset", "register", "registration", "user"];

// Pages retired in the archive, with where their URLs now point.
const RETIRED = {
  "updates": "/about/", "support-thuses": "/about/", "faq": "/about/",
  "faq/all-about-latex-on-thuses": "/about/",
  "faq/when-writing-a-post-the-preview-doesnt-render-latex-formulas-what-can-i-do": "/about/",
  "best/all": "/", "best/week": "/", "best/month": "/", "best/year": "/",
  "categories": "/", "authors": "/", "recent-posts": "/", "members": "/",
  "page/2": "/", "page/3": "/",
};
const posts = [];
// Whole sections retired: listings by author, category and tag, and the FAQ.
const RETIRED_PREFIX = { "author/": "/", "category/": "/", "tag/": "/", "faq/": "/about/" };
const retiredTarget = (key) => RETIRED[key] ?? Object.entries(RETIRED_PREFIX).find(([pre]) => (key + "/").startsWith(pre))?.[1];

const HEADER = `<header class="site-header">
  <div class="site-bar">
    <a class="wordmark" href="/">Thuses</a>
    <span class="tagline">Math discussions</span>
    <nav class="site-nav" aria-label="Site"><a href="/about/">About</a></nav>
  </div>
  <p class="archive-notice" role="note">An archive of posts from 2021 to 2023. Posting and comments are closed.</p>
</header>`;

const stats = { pages: 0, formulas: 0, fallbacks: 0, failures: [] };

// Shorthands the authors defined in QuickLaTeX preambles (not saved in the
// pages). Each one is set to match how the original images rendered it.
const MACROS = {
  "\\Pic": "\\operatorname{Pic}", "\\pic": "\\operatorname{Pic}",
  "\\Spec": "\\operatorname{Spec}", "\\spec": "\\operatorname{Spec}",
  "\\Div": "\\operatorname{Div}", "\\Cl": "\\operatorname{Cl}",
  "\\codim": "\\operatorname{codim}", "\\rk": "\\operatorname{rk}",
  "\\GL": "\\operatorname{GL}", "\\SL": "\\operatorname{SL}", "\\Ind": "\\operatorname{Ind}",
  "\\units": "\\mathcal{O}_{K,S}^\\times/\\mathcal{O}_{K,S}^{\\times 2}",
  "\\fp": "\\mathfrak{p}", "\\fm": "\\mathfrak{m}", "\\p": "\\mathfrak{p}",
  "\\cO": "\\mathcal{O}", "\\OO": "\\mathcal{O}",
  "\\bZ": "\\mathbf{Z}", "\\bA": "\\mathbf{A}", "\\bP": "\\mathbf{P}",
  "\\Z": "\\mathbf{Z}", "\\N": "\\mathbf{N}", "\\R": "\\mathbb{R}", "\\C": "\\mathbb{C}",
  "\\qbar": "\\overline{\\mathbf{Q}}", "\\ov": "\\overline{#1}",
  "\\id": "\\mathrm{id}", "\\sat": "\\mathrm{sat}", "\\qed": "\\square",
  "\\dibar": "\\bar{\\partial}", "\\ss": "\\text{ß}",
  // Typos in the source that QuickLaTeX rendered anyway.
  "\\nablda": "\\nabla", "\\susbet": "\\subset",
  "\\udots": "\\mathinner{\\kern1mu\\raisebox{1pt}{.}\\kern2mu\\raisebox{4pt}{.}\\kern2mu\\raisebox{7pt}{.}\\kern1mu}",
};

// Environments KaTeX lacks, rewritten to equivalents it has.
// Diagrams whose original images were lost on the server, redrawn by hand.
const REDRAWN = {
  "\\begin{tikzcd} \\text{Bl}_Z A \\ar{r}{\\tilde{\\iota}}\\ar{d}{p} & \\text{Bl}_Z A\\ar{d}{p} \\\\ A \\ar{r}{\\iota} & A \\end{tikzcd}":
    "\\begin{CD} \\text{Bl}_Z A @>{\\tilde{\\iota}}>> \\text{Bl}_Z A \\\\ @V{p}VV @VV{p}V \\\\ A @>{\\iota}>> A \\end{CD}",
};

function adapt(tex) {
  if (REDRAWN[tex]) return REDRAWN[tex];
  return tex
    .replace(/\\begin\{theorem\}/g, "").replace(/\\end\{theorem\}/g, "")
    .replace(/\\begin\{eqnarray\*?\}/g, "\\begin{array}{rcl}").replace(/\\end\{eqnarray\*?\}/g, "\\end{array}")
    .replace(/\\begin\{multline\*?\}/g, "\\begin{gathered}").replace(/\\end\{multline\*?\}/g, "\\end{gathered}")
    .replace(/\\label\{[^}]*\}/g, "");
}

function latexFromAlt(alt) {
  let s = alt.trim();
  let display = false;
  const strip = (a, b) => s.startsWith(a) && s.endsWith(b) ? (s = s.slice(a.length, s.length - b.length), true) : false;
  if (strip("\\[", "\\]") || strip("$$", "$$")) display = true;
  else if (strip("\\(", "\\)") || strip("$", "$")) display = false;
  else if (/^\\begin\{/.test(s)) display = true;
  return { tex: s.trim(), display };
}

function renderFormula($, img, file) {
  const $img = $(img);
  const alt = $img.attr("alt") || "";
  const { tex, display: altDisplay } = latexFromAlt(alt);
  const display = altDisplay || $img.hasClass("ql-img-displayed-equation");
  stats.formulas++;
  try {
    const html = katex.renderToString(adapt(tex), { displayMode: display, throwOnError: true, strict: "ignore", trust: false, macros: { ...MACROS }, output: "htmlAndMathml" });
    $img.replaceWith(html);
  } catch (e) {
    // KaTeX can't do this one (e.g. TikZ or a custom package): keep the image.
    stats.fallbacks++;
    stats.failures.push(`${file}\t${String(e.message).slice(0, 120)}\t${tex.slice(0, 80)}`);
    $img.attr("src", localize($img.attr("src")));
    $img.removeAttr("title");
  }
}

function localize(url) {
  if (!url) return url;
  return url.replace(/^https?:\/\/(www\.)?thuses\.com(?=\/|$)/, "") || "/";
}

function transform(html, file) {
  const $ = cheerio.load(html, { decodeEntities: false });

  // Scripts, WordPress head clutter, feeds and API links.
  $("script").not('[type="application/ld+json"]').remove();
  $("noscript").remove();
  $('link[rel="alternate"], link[rel="EditURI"], link[rel="wlwmanifest"], link[rel="shortlink"], link[rel="pingback"], link[rel="https://api.w.org/"], link[rel="dns-prefetch"]').remove();
  $('link[href*="wp-json"], link[href*="xmlrpc"]').remove();
  // Outside fonts and Bootstrap CDN -> self-hosted copies.
  $('link[href*="fonts.googleapis"], link[href*="fonts.gstatic"]').remove();
  $('link[href*="bootstrapcdn"]').attr("href", "/vendor/bootstrap.min.css").removeAttr("integrity").removeAttr("crossorigin");

  // Formulas.
  $("img.ql-img-inline-formula, img.ql-img-displayed-equation").each((_, img) => renderFormula($, img, file));

  // Comment and login forms; comments themselves stay.
  $(".wpd-form-wrap, .wpd-form, .wpd-login-to-comment, .wpd-comment-info-bar, .wpdiscuz-comment-pagination, .wpd-comment-footer, #wpdiscuz-loading-bar, #wpdiscuz-comment-message, .wpd-thread-filter, .wpd-load-more-submit-wrap, .comment-respond, form.search-form, form[role=search], .wpd-social-login, .post-views, .wpd-vote, .wpd-reply-button").remove();

  // Votes, "Leave a comment" prompts, and links into WordPress or accounts.
  $('[id^="vote-"]').remove();
  $('.comments-link a[href$="#respond"]').closest(".comments-link").remove();
  $('a[href*="/wp-admin/"], a[href$="/login/"]').each((_, a) => {
    const li = $(a).closest("li");
    li.length ? li.remove() : $(a).remove();
  });
  for (const d of DROP) $(`a[href$="/${d}/"], a[href$="/${d}"]`).closest("li").remove();

  // One menu item: About.
  const navs = $("header.site-header nav");
  navs.slice(1).remove();
  navs.first().replaceWith('<nav class="primary-navigation" aria-label="Site"><ul class="menu"><li><a href="/about/">About</a></li></ul></nav>');
  $("header.site-header .d-flex").has("form, :empty").remove();

  // Homepage tabs and ranking buttons.
  $(".nav-tabs, .btn-group, .pagination, .navigation.pagination, nav.posts-navigation").remove();

  // Links into retired pages go where those pages now redirect.
  $("a[href]").each((_, a) => {
    const href = localize($(a).attr("href"));
    const key = href.replace(/^\/|\/$/g, "");
    const target = href.startsWith("/") ? retiredTarget(key) : undefined;
    if (!target) return;
    // Bylines and category/tag links become plain text; other links follow the redirect.
    if (/^(author|category|tag)\//.test(key)) $(a).replaceWith($(a).html());
    else $(a).attr("href", target);
  });

  // Merged About page.
  if (file === "about/index.html") $(".entry-content").first().html(fs.readFileSync(path.join(ROOT, "static/about.html"), "utf8"));

  // Remember posts for the homepage list.
  if ($("body").hasClass("single-post")) {
    const t = $(".entry-title").first();
    posts.push({
      url: "/" + file.replace(/index\.html$/, ""),
      title: (t.find("a").first().html() ?? t.html()).trim(),
      authors: $(".byline .author").map((_, a) => $(a).text().trim()).get().filter((v, i, arr) => arr.indexOf(v) === i),
      date: $("time.entry-date").first().attr("datetime") || $("time").first().attr("datetime") || "",
    });
  }

  // Absolute site URLs -> root-relative.
  for (const attr of ["href", "src", "action", "content"]) {
    $(`[${attr}]`).each((_, el) => {
      const v = $(el).attr(attr);
      if (/^https?:\/\/(www\.)?thuses\.com/.test(v)) {
        if (attr === "content" || $(el).is('link[rel="canonical"]')) return; // keep canonical/og absolute
        $(el).attr(attr, localize(v));
      }
    });
  }
  $("[srcset]").each((_, el) => $(el).attr("srcset", $(el).attr("srcset").replace(/https?:\/\/(www\.)?thuses\.com/g, "")));

  // Profile pages are not archived: commenter names become plain text.
  $('a[href^="/user/"]').each((_, a) => $(a).replaceWith($(a).html()));
  $('a[href="/register/"]').each((_, a) => $(a).replaceWith($(a).html()));

  // Cloudflare's email obfuscation needs its script; decode to plain links.
  $("[data-cfemail]").each((_, el) => {
    const hex = $(el).attr("data-cfemail");
    const key = parseInt(hex.slice(0, 2), 16);
    let email = "";
    for (let i = 2; i < hex.length; i += 2) email += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    const a = $(el).closest('a[href*="email-protection"]');
    if (a.length) a.attr("href", `mailto:${email}`).text(email);
    else $(el).replaceWith(email);
  });
  $('a[href*="/cdn-cgi/l/email-protection#"]').each((_, a) => {
    const hex = $(a).attr("href").split("#")[1];
    const key = parseInt(hex.slice(0, 2), 16);
    let email = "";
    for (let i = 2; i < hex.length; i += 2) email += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    $(a).attr("href", `mailto:${email}`);
  });

  // KaTeX styles and the archive note.
  // Fetch the text and math fonts alongside the CSS, so text paints in its final font.
  const fonts = ["/fonts/source-serif-4-latin-wght-normal.woff2", "/fonts/source-sans-3-latin-wght-normal.woff2"];
  if ($(".katex").length) fonts.push("/katex/fonts/KaTeX_Main-Regular.woff2", "/katex/fonts/KaTeX_Math-Italic.woff2");
  $("head").prepend(fonts.map((f) => `<link rel="preload" href="${f}" as="font" type="font/woff2" crossorigin>`).join("\n") + "\n");
  $("head").append('\n<link rel="stylesheet" href="/katex/katex.min.css">\n<link rel="stylesheet" href="/archive.css">\n');
  const header = $("header.site-header").first();
  if (header.length) header.replaceWith(HEADER);
  else $("body").prepend(HEADER);

  stats.pages++;
  return $.html();
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

fs.rmSync(OUT, { recursive: true, force: true });
// wpDiscuz styles every span and resets line heights inside comments, which
// collapses KaTeX's stacked boxes (subscripts float away). Keep math out of those rules.
const NOT_KATEX = ":not(.katex, .katex *)";
function spareKatex(css) {
  return css
    .replace(/#wpdcom \*\{/g, `#wpdcom *${NOT_KATEX}{`)
    .replace(/#wpdcom \.wpd-comment-text \*\{/g, `#wpdcom .wpd-comment-text *${NOT_KATEX}{`)
    .replace(/#comments #wpdcom span,#respond #wpdcom span,#wpdcom span\{/g,
      `#comments #wpdcom span${NOT_KATEX},#respond #wpdcom span${NOT_KATEX},#wpdcom span${NOT_KATEX}{`);
}

for (const file of walk(SRC)) {
  const rel = path.relative(SRC, file);
  if (rel.startsWith("_") || rel.endsWith(".php")) continue;
  if (DROP.some((d) => rel === `${d}/index.html`)) continue;
  if (rel.endsWith("index.html") && retiredTarget(rel.replace(/\/?index\.html$/, ""))) continue;
  if (/^wp-content\/plugins\/.*\.js$|^wp-includes\/js\/|^wp-content\/cache\/autoptimize\/js\//.test(rel)) continue;
  const out = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (rel.endsWith(".html")) fs.writeFileSync(out, transform(fs.readFileSync(file, "utf8"), rel));
  else if (rel.endsWith(".css")) fs.writeFileSync(out, spareKatex(fs.readFileSync(file, "utf8")));
  else fs.copyFileSync(file, out);
}

// Homepage: one list of every post, newest first.
{
  const home = path.join(OUT, "index.html");
  const $ = cheerio.load(fs.readFileSync(home, "utf8"), { decodeEntities: false });
  posts.sort((a, b) => b.date.localeCompare(a.date));
  const fmt = (d) => d ? new Date(d).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "";
  const items = posts.map((p) => `<li><a href="${p.url}">${p.title}</a><span class="post-meta">${p.authors.join(", ")}${p.authors.length && p.date ? " · " : ""}${p.date ? `<time datetime="${p.date}">${fmt(p.date)}</time>` : ""}</span></li>`).join("\n");
  $(".site-main").first().html(`<h2 class="list-title">All posts</h2>\n<ol class="post-list" reversed>\n${items}\n</ol>`);
  fs.writeFileSync(home, $.html());
}

// KaTeX assets, archive styles, fonts, redirects.
const katexDist = path.join(ROOT, "node_modules/katex/dist");
fs.mkdirSync(path.join(OUT, "katex/fonts"), { recursive: true });
fs.copyFileSync(path.join(katexDist, "katex.min.css"), path.join(OUT, "katex/katex.min.css"));
for (const f of fs.readdirSync(path.join(katexDist, "fonts")).filter((f) => f.endsWith(".woff2")))
  fs.copyFileSync(path.join(katexDist, "fonts", f), path.join(OUT, "katex/fonts", f));
fs.copyFileSync(path.join(ROOT, "static/archive.css"), path.join(OUT, "archive.css"));
fs.copyFileSync(path.join(ROOT, "static/404.html"), path.join(OUT, "404.html"));
fs.copyFileSync(path.join(ROOT, "static/_headers"), path.join(OUT, "_headers"));
fs.cpSync(path.join(ROOT, "static/fonts"), path.join(OUT, "fonts"), { recursive: true });
fs.cpSync(path.join(ROOT, "static/vendor"), path.join(OUT, "vendor"), { recursive: true });
fs.cpSync(path.join(ROOT, "static/img"), path.join(OUT, "img"), { recursive: true });
fs.writeFileSync(path.join(OUT, "_redirects"), [...DROP.map((d) => [`/${d}/`, "/"]), ...Object.entries(RETIRED).map(([k, v]) => [`/${k}/`, v]), ["/best/", "/"], ...Object.entries(RETIRED_PREFIX).map(([k, v]) => [`/${k}*`, v])].map(([a, b]) => `${a} ${b} 301`).join("\n") + "\n");

fs.writeFileSync(path.join(ROOT, "build-report.txt"), stats.failures.join("\n") + "\n");
console.log(`${stats.pages} pages, ${stats.formulas} formulas, ${stats.fallbacks} kept as images (see build-report.txt)`);
