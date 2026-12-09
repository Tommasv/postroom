# Command line check

Check rendered templates offline, for example before a push. Exit code 1 means issues at the `--fail-on` level
(default `error`) were found:

```bash
docker run --rm -v "$PWD":/work -w /work ghcr.io/tommasv/postroom:0.4 postroom check var/mail/*.html --client outlook-windows,gmail-web
```

Options: `--client <id,...>` limits the clients, `--fail-on error|warning|never`,
`--format text|json|junit|codequality|github` (`--json` is short for `--format json`), `--output <file>` writes the
formatted result to a file and prints the text summary, `--baseline <report.json>` reports and fails only on findings
that are not in an earlier `--format json` result, `--seznam-profile <file.json>` uses a Seznam Email profile exported
from the web UI.
Client ids: `outlook-windows`, `outlook-new`, `outlook-com`, `gmail-web`, `gmail-android`, `gmail-ios`,
`apple-mail-macos`, `apple-mail-ios`, `seznam`.

### In CI

`junit` and `codequality` show the findings in GitLab merge requests (test report and Code Quality widget), `github`
prints annotations for GitHub Actions. With a baseline from the main branch, a merge request fails only on what it
makes worse. A GitLab CI example, where an earlier job renders the templates into `var/mail`:

```yaml
email-check:
  image: ghcr.io/tommasv/postroom:0.4
  script:
    - postroom check var/mail/*.html --format json --output postroom.json --fail-on never
    - postroom check var/mail/*.html --format codequality --output gl-code-quality.json
        $([ -f baseline/postroom.json ] && echo --baseline baseline/postroom.json)
  artifacts:
    when: always
    paths: [postroom.json]
    reports:
      codequality: gl-code-quality.json
```

Store `postroom.json` from the main branch (for example with `needs: [{pipeline: …, artifacts: true}]` or a cache) as
`baseline/postroom.json` to compare with it.

# Live template preview

`postroom watch` imports rendered `.html` (and `.eml`) files into a running Postroom and imports them again on
every save, so the inbox shows client checks while you edit a template. The project is `templates` by default and the
subject is the `<title>` or the file name:

```bash
docker run --rm -v "$PWD/var/mail":/work ghcr.io/tommasv/postroom:0.4 postroom watch /work --url http://host.docker.internal:8025
```

Mark the first good version as the baseline and every save is compared with it.
