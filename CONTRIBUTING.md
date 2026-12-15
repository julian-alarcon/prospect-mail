# Contributing to Prospect Mail

Thank you for your interest in contributing to Prospect Mail! This document
provides guidelines and information for contributing to the project.

## Code of Conduct

This project welcomes contributions from everyone. Please be respectful and
professional in all interactions. We aim to create a welcoming environment for
all contributors.

## Getting Started

Before you begin:

- Install [git](https://git-scm.com/) and [Node.js](https://nodejs.org/) v24.x LTS
- Read the [README.md](README.md)
- Check existing [issues](https://github.com/julian-alarcon/prospect-mail/issues)
  and [pull requests](https://github.com/julian-alarcon/prospect-mail/pulls) to
  avoid duplicate work

## Development Setup

```shell
# Fork on GitHub, then clone your fork
git clone https://github.com/YOUR-USERNAME/prospect-mail.git
cd prospect-mail

# Add upstream remote
git remote add upstream https://github.com/julian-alarcon/prospect-mail.git

# Install and run
npm install
npm start                  # Normal start
npm run start-minimized    # Start minimized
```

### Troubleshooting Sandbox Issues

If you get a SUID sandbox error during development,

```text
The SUID sandbox helper binary was found, but is not configured correctly
```

disable the sandbox:

```shell
# One-time (recommended)
ELECTRON_DISABLE_SANDBOX=1 npm start

# Persistent (add to ~/.bashrc or ~/.zshrc)
export ELECTRON_DISABLE_SANDBOX=1
```

**Note:** This only affects local development. Production builds handle sandboxing correctly.

### Building Linux Packages

Install dependencies for your target format, then build:

```shell
# Snap
sudo snap install snapcraft --classic
npm run dist:linux:snap

# Flatpak
sudo apt install flatpak flatpak-builder
flatpak remote-add --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak install -y --system flathub org.freedesktop.{Platform,Sdk}//25.08 org.electronjs.Electron2.BaseApp//25.08
npm run dist:linux:flatpak

# Deb
sudo apt install fakeroot dpkg
npm run dist:linux:deb

# Pacman
sudo apt install libarchive-tools
npm run dist:linux:pacman
```

## Project Structure

```shell
prospect-mail/
├── .github/          # GitHub workflows, issue templates, and configuration
├── build/            # Build assets (icons, etc.)
├── misc/             # Miscellaneous files (screenshots, etc.)
├── public/           # Scripts injected into the Outlook web app (unread observer, etc.)
├── assets/           # Runtime icons (tray, notifications)
├── src/              # Source code
│   ├── controller/   # Application controllers
│   │   ├── about-preload.js
│   │   ├── about-window.js
│   │   ├── client-injector.js
│   │   ├── mail-window-controller.js
│   │   ├── preload.js
│   │   └── tray-controller.js
│   ├── about.html    # About window markup
│   ├── main.js       # Main application entry point
│   └── settings.js   # Centralized settings store (defaults + migration)
├── package.json      # Project configuration and dependencies
└── README.md         # Project documentation
```

## Development Workflow

### Creating a Branch

Create a branch:

```shell
git checkout -b your-feature-fix-branch-name
```

### Making Changes

1. Make your changes in your feature branch
2. Test your changes locally
3. Commit your changes using conventional commit format (see commit prefixes in
   [changelog generation](#automatic-changelog-generation))
4. Keep commits focused and atomic

Examples:

```shell
feat: add support for custom notification sounds
fix: resolve tray icon not appearing on Windows
fix: #123 resolve crash when opening calendar view
```

## Coding Standards

* Use consistent indentation (the project uses JavaScript)
* Follow existing code style and patterns
* Write clear, self-documenting code
* Add comments for complex logic
* Avoid introducing security vulnerabilities (XSS, SQL injection, command injection, etc.)
* Keep changes focused and avoid unnecessary refactoring

## Testing

Before submitting your changes:

1. Run the unit tests and the linter (both are required PR checks):

```shell
npm test
npm run lint
```

   The PR checks also run `npm run test:e2e`: Playwright smoke tests ([e2e/](e2e/)) that launch the packaged app against a local fake Outlook page, so no account or network is needed. Locally, `npm run test:e2e` tests `electron .`; set `PROSPECT_EXECUTABLE=dist/linux-unpacked/prospect-mail` (after `npm run pack`) to test a packaged build.

2. Test the application locally by running:

```shell
npm start
```

3. Build the application for your platform to ensure there are no build errors:

For Linux:
```shell
npm run dist:linux
```

For macOS:
```shell
npm run dist:mac
```

For Windows:
```shell
npm run dist:windows
```

4. Test the functionality you've added or modified
5. Verify that existing features still work correctly

## Submitting Changes

### Pull Request Process

1. Update your fork with the latest changes from upstream:

```shell
git fetch upstream
git rebase upstream/main
```

2. Push your changes to your fork:

```shell
git push origin your-branch-name
```

3. Create a Pull Request from your fork to the main repository
4. Fill in the pull request template with:
   * A clear description of the changes
   * Reference to related issues (if applicable)
   * Screenshots or videos for UI changes
   * Testing steps

5. Wait for review and address any feedback

### Review Process

* Maintainers will review your pull request
* Address any requested changes or feedback
* Once approved, a maintainer will merge your pull request

## Release Process

This section describes how new versions of Prospect Mail are released. This is primarily for maintainers but provides transparency for contributors.

Releases are automated by [release-please](https://github.com/googleapis/release-please-action). Nobody runs `npm version` or pushes tags by hand.

### The flow

1. **Merge PRs into `main`** with conventional commit messages. The commit type decides the version bump (see [changelog generation](#automatic-changelog-generation)).
2. **release-please opens (or updates) a Release PR** named `chore(main): release X.Y.Z`. It bumps `package.json` + `package-lock.json` and updates `CHANGELOG.md`. To force a version, add a `Release-As: 1.4.0` footer to a commit.
3. **Merging the Release PR** creates the `vX.Y.Z` tag and the GitHub release. [scripts/release-contributors.mjs](scripts/release-contributors.mjs) then adds "by @author" to each line, a Contributors list, New Contributors and a `Full Changelog` link (run it with a tag and no `--apply` for a dry run).
4. **The tag triggers [publish.yml](.github/workflows/publish.yml)**, which builds on 7 runners and attaches every artifact to the release:
   - Linux (x64, arm64): AppImage, deb, pacman, rpm, snap, flatpak, tar.gz
   - macOS (arm64, x64): dmg, zip
   - Windows (x64, arm64): exe, msi
   - The snaps are also published to the Snap Store **stable** channel.
   - A final job attaches `SHA256SUMS`, a CycloneDX SBOM and `THIRD_PARTY_LICENSES.md` (from [scripts/generate-compliance.sh](scripts/generate-compliance.sh)), and signs a build provenance attestation for every asset.

Every PR runs the same packaging matrix with `--publish never` ([ci.yml](.github/workflows/ci.yml) + [build.yml](.github/workflows/build.yml)), so a broken build shows up before merge.

> [!NOTE]
> release-please runs as the `julian-alarcon-releaser` GitHub App (repository variable `RELEASE_APP_CLIENT_ID`, secret `RELEASE_APP_PRIVATE_KEY`), because tags pushed with the default `GITHUB_TOKEN` don't trigger other workflows.

### Automatic Changelog Generation

Release notes and `CHANGELOG.md` are grouped by commit type (configured in [release-please-config.json](release-please-config.json)):

| Commit type                                        | Bump  | Changelog section    |
| -------------------------------------------------- | ----- | -------------------- |
| `feat!:`, `fix!:`, `BREAKING CHANGE:` footer       | major | ⚠ BREAKING CHANGES   |
| `feat:`                                            | minor | 🚀 Features          |
| `security:`                                        | patch | 🔒 Security          |
| `fix:`                                             | patch | 🐛 Bug Fixes         |
| `perf:`                                            | patch | 🌟 Enhancements      |
| `revert:`                                          | patch | ⏪ Reverts           |
| `docs:`                                            | patch | 📚 Documentation     |
| `build:`, `ci:`, `chore:`, `refactor:`, `style:`, `test:` | none | hidden |

Dependencies are updated by [Renovate](renovate.json). Electron bumps use `fix(deps):` so they cut a patch release.

### Manual Snap Store Release

If needed, you can manually upload and release a snap:

```shell
snapcraft login
snapcraft upload --release=stable prospect-mail_x.y.z_arch.snap
```

#### Rotating the CI Snap Store token

The automated release uses the `SNAPCRAFT_TOKEN` repository secret. Store tokens
expire, so regenerate and update it when a release job fails to publish:

```shell
snapcraft login
snapcraft export-login \
  --channels beta,stable \
  --acls package_access,package_push,package_release \
  --expires 2027-12-31 \
  snapcraft-token.txt
gh secret set SNAPCRAFT_TOKEN --repo julian-alarcon/prospect-mail < snapcraft-token.txt
rm snapcraft-token.txt
```

> Update the secret **before** re-running a failed job. GitHub injects secrets
> when a job starts, so a re-run that began before the update still uses the old
> token.

## Reporting Issues

### Bug Reports

When reporting bugs, please use the [bug report template](.github/ISSUE_TEMPLATE/bug_report.md) and include:

- A clear description of the bug
- Steps to reproduce the issue
- Expected behavior
- Screenshots (if applicable)
- System information:
  - OS (e.g., Ubuntu 24.04, Windows 11, macOS 15)
  - Installation source (deb, rpm, snap, AppImage, tar.gz, Snapstore, exe, msi, dmg)
  - Version (e.g., 1.3.2)
- Any additional context
- Use shortcut Ctrl + Shift + I, or open with command
  `export NODE_ENV="development" && prospect-mail` to view Developer Tools.

Check if the issue occurs with different build types (AppImage, deb, rpm, etc.).

### Security Issues

If you discover a security vulnerability, please report it privately to the
maintainer rather than creating a public issue.

## Feature Requests

When requesting features, please use the [feature request template](.github/ISSUE_TEMPLATE/feature_request.md)
and include:

- A clear description of the problem or use case
- Your proposed solution
- Alternative solutions you've considered
- Version you're using (if applicable)
- Any additional context or screenshots

## Architecture and Dependencies

### Core Components

- **Node.js**: v24.x LTS
- **npm**: (comes with Node.js)
- **Electron**: v44.x
- **electron-builder**: v26.x
- **electron-store**: v8.2.0

### Platform-Specific Notes

#### Linux

- Snap builds use `core24` base with strict confinement (built via LXD)
- Flatpak builds use the `25.08` runtime
- Multiple package formats supported: AppImage, deb, pacman, rpm, snap, flatpak, tar.gz
- Architectures: x64, arm64
- Requires `libarchive-tools` for pacman builds

#### macOS

- Builds for arm64 (Apple Silicon) and x64 (Intel)
- Category: productivity
- DMG packaging with no update info

#### Windows

- Builds for x64 and arm64
- NSIS and MSI installers available
- Windows 10+ required

## Getting Help

If you need help or have questions:

- Check the [README.md](README.md) for general documentation
- Look through existing [issues](https://github.com/julian-alarcon/prospect-mail/issues)
- Create a new issue with your question
- Be specific and provide context

## License

By contributing to Prospect Mail, you agree that your contributions will be
licensed under the [MIT License](LICENSE).

---

Thank you for contributing to Prospect Mail!
