# Directory logos

The directory Sheet links each company's logo on another site (LinkedIn, Google image
thumbnails, Crunchbase, company sites). Those links break without warning, so
`fetch.js` downloads each one into `assets/logos/<name>.<ext>` and lists it in
`data/logos.json`. The directory and market map use the saved copy first and fall back
to the Sheet's link.

    node scripts/logos/fetch.js                    # read the published Sheet
    node scripts/logos/fetch.js --companies f.csv  # read the directory from a file
    node scripts/logos/fetch.js --dry-run          # report only
    node --test scripts/logos/test.js

- **Source:** the Sheet's `logo` link. Google favicon links are asked for 128px. A company
  with no logo link, or whose link is broken or is not an image, gets its website's icon.
- **Checks:** the file must be an image by its contents (PNG, JPEG, GIF, WebP, AVIF, ICO or SVG),
  under 1 MB. SVGs with scripts, event handlers or outside links are refused, since the
  saved file can also be opened directly on the site.
- **Failures keep the old copy:** a link that breaks later never blanks a logo that worked.
- **To change a logo,** change the link in the Sheet; the next run (Mondays, or run the
  "Directory logos" workflow by hand) replaces the file.
