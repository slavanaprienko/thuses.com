# thuses.com archive

A static, read-only copy of the Thuses WordPress site.

- `mirror/`: the pages the archive keeps (home, About and every post with its comments), as downloaded from the live site by `scripts/mirror.py`, at their original URLs. Commenter avatars point to a plain default picture.
- `scripts/build.mjs`: turns the mirror into `dist/`. It renders formulas with KaTeX from their LaTeX source, removes WordPress scripts, forms and votes, and adds the archive notice.
- `build-report.txt`: the few formulas KaTeX can't draw (commutative diagrams); they keep their original images.

Build with `npm run build`; preview with `python3 -m http.server -d dist`.

## License

The code in `scripts/` and `static/` is released under the MIT License. The posts and comments belong to their authors and are not covered by that license.
