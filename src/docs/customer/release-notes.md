# Release notes

Read this before every upgrade: what changed, and whether a backup is required first.

## Unreleased

- **Move from another tool.** **Reports → Add report → Move from another tool**: add the numbers exported from the old report (Power BI, Tableau,
  Looker, Excel), build the new one with AI, and Dixi compares them one by one. Publish waits until every difference is corrected, or
  accepted by the report owner with a reason. An Excel record of the comparison is kept. See `move-a-report.md`. Other reports publish as before.
- **Faster with many reports and people.** The reports list, People, Health and opening a report no longer slow down as the number of
  reports, people and recorded views grows.
- First open-source release of Dixi under the GNU AGPL-3.0. No license key, no trial period and no plan limits:
  every feature, including single sign-on through oauth2-proxy, works without one.
- Settings → About shows the running version; `/_dixi/version` returns it as JSON.
- `DIXI_POWERED_BY=off` hides the «Powered by Dixi» badge on report pages, share links and report e-mails.
