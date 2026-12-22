# Release notes

Read this before every upgrade: what changed, and whether a backup is required first.

## Unreleased

- **Faster with many reports and people.** The reports list, People, Health and opening a report no longer slow down as the number of
  reports, people and recorded views grows.
- **Fixed:** after a restart, Dixi no longer forgets the datasets, row counts and columns shown in the **Data** tab of a report until its next refresh.
- First open-source release of Dixi under the GNU AGPL-3.0. No license key, no trial period and no plan limits:
  every feature, including single sign-on through oauth2-proxy, works without one.
- Settings → About shows the running version; `/_dixi/version` returns it as JSON.
- `DIXI_POWERED_BY=off` hides the «Powered by Dixi» badge on report pages, share links and report e-mails.
