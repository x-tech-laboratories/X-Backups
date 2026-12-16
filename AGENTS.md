# Instructions for AI agents

## X-Tech standards

- Follow the [Application Standard](https://x-tech-laboratories.github.io/standards/application/) and the
  [Design Guidelines](https://x-tech-laboratories.github.io/standards/design/), whose source is `src/content/docs/standards/`
  in [x-tech-laboratories.github.io](https://github.com/x-tech-laboratories/x-tech-laboratories.github.io). Ask before
  changing either, since a change applies to every X-app.
- Use [X-App](https://github.com/x-tech-laboratories/X-App) and Halon ([X-Themes](https://github.com/x-tech-laboratories/X-Themes))
  before writing your own code: check the module table in the X-App README first.
- A feature another app could use belongs in X-App, or Halon for styling, with tests and a README row. If that is out
  of reach, open an issue for it in X-App.

## Documentation

The `docs/` folder is the GitHub Pages site at <https://x-tech-laboratories.github.io/X-Backups/>, built by Jekyll with
the just-the-docs theme straight from `main`; every page needs its front matter.

- Work to do is a GitHub issue. `docs/roadmap.md` keeps only long-term themes linking issues; release notes come from
  the Conventional Commit titles, so there is no changelog to edit.
- `docs/architecture.md` describes what exists now. When an issue's work ships, the same pull request describes it
  there and closes the issue.
- A change people notice when running or using X-Backups updates the matching page under `docs/user/`.
