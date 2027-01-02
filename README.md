# Docket

Plan projects and your day in one workspace.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/docket-site/public/assets/product/today-wide-dark-f8a7f9ad.webp">
  <img alt="A day in Docket, with tasks beside a calendar" src="apps/docket-site/public/assets/product/today-wide-light-6b76a6c2.webp">
</picture>

Docket keeps a team's projects and each person's daily schedule together. You break a project into tasks, then put those tasks on your calendar.

## Status

Docket is in active development, and you can use it today at [clearthedocket.com](https://clearthedocket.com). A personal workspace is free. Athena, its built-in assistant, is invite-only for now.

Docket runs as a hosted service. There is no supported way to host it yourself yet.

## Install

There is nothing to install. [Sign up](https://clearthedocket.com), then read [the guide](https://app.clearthedocket.com/docs/guides/what-docket-is), which explains how tasks, projects, programs and initiatives fit together.

Docket also has an MCP server, so AI assistants can read and update your work. To add it to Claude Code:

```sh
claude mcp add --transport http docket https://api.clearthedocket.com/mcp
```

## Build

Installing Docket's dependencies needs access to private [Hypertext Studio](https://hypertext.studio) packages, so only Studio members can build it today. [Development](docs/DEVELOPMENT.md) has the steps.

## Code

Docket is written in TypeScript. The folders and this repository still use Athena, an earlier name, in places.

| Folder     | Contents                                                   |
| ---------- | ---------------------------------------------------------- |
| `apps/web` | The web app, built with Next.js                            |
| `apps/api` | The API and MCP server, built with Hono                    |
| `domains`  | Business rules shared by the apps                          |
| `packages` | Shared libraries, including the database and design system |

## Documentation

- [User guide](https://app.clearthedocket.com/docs/guides/what-docket-is)
- [Development](docs/DEVELOPMENT.md)

## Contributing

[Bug reports and ideas](https://github.com/TheHypertextStudio/athena-web/issues) are welcome. We don't accept pull requests yet.

Report security problems [privately on GitHub](https://github.com/TheHypertextStudio/athena-web/security/advisories/new).

## License

[MIT](LICENSE)
