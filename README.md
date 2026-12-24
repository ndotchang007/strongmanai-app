# Strongman AI — app

The signed-in training app. Design and data rules are in [design.md](design.md).

The `strongmanai`, `strongmanai-blog` and `strongmanai-app` repos are one product on three subdomains, all using the API at `api.strongmanai.com`:

| Repo | Site |
|------|------|
| `strongmanai` | strongmanai.com: landing, about, legal, login and account emails |
| `strongmanai-blog` | blog.strongmanai.com: articles, version notes, surveys |
| `strongmanai-app` | app.strongmanai.com: the signed-in app and its install page |

Every address is fixed to these official domains (see `shared/sites.js` and `shared/api.js`); there is no local setup. Sign-in uses cookies on `strongmanai.com`, so it only works on the live sites.

Hosted on GitHub Pages; the domain is in `CNAME`. Old and moved addresses are handled by `js/routes.js`, which runs on `404.html`.

These files are the same in all three repos, so change them together: `shared/sites.js`, `shared/api.js`, `shared/cookie-consent.js`, `shared/marketing-nav.js`, `shared/theme.js`, `css/marketing-nav.css`, `css/about.css`, `css/theme.css`, `css/overlay-stack.css`, `css/site-fonts.css`, `css/cookie-consent.css`.
