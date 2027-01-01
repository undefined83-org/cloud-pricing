# cloud-pricing

Find and compare cloud server prices from your terminal, and see what a Terraform
change costs per month. The prices are the live ones from
[cloud-pricing.undefined83.com](https://cloud-pricing.undefined83.com), always per
month, in EUR and without VAT.

```sh
npx github:undefined83-org/cloud-pricing find --region eu --cpu 4 --ram 8 --max-eur 15
npx github:undefined83-org/cloud-pricing compare hetzner:cx23 contabo:cloud-vps-4
```

It needs Node.js 22 or newer, and no account or key. To type just `cloud-pricing`,
install it with `npm install -g github:undefined83-org/cloud-pricing`. It is not on
the npm registry yet, so do not install a package of that name from there.

This repository is a copy: the tool is developed in our own GitLab, and `dist/` is
built there. Please report problems and ideas in the
[issues](https://github.com/undefined83-org/cloud-pricing/issues).

## Commands

### `cloud-pricing find`

Search active VPS offers sorted by monthly total in EUR (net of VAT):

```sh
cloud-pricing find --region eu --cpu 4 --ram 8 --max-eur 15 [--available] [--ipv4] [--limit 10] [--json]
```

Options:

- `--region <id>`: continent slug, alias (`eu`, `na`, `sa`, `uk`, `me`, `oc`, `af`),
  country code (`de`, `us`), or location id (`de-frankfurt`)
- `--cpu <n>`: minimum vCPU count
- `--ram <n>`: minimum memory in GiB
- `--max-eur <n>`: maximum monthly total in EUR (includes separate boot disk and paid IPv4)
- `--available`: only plans with confirmed available stock (`avail=confirmed`)
- `--ipv4`: only plans with a public IPv4 address; leaves out plans whose IPv4 status
  is unknown and prints how many were left out
- `--provider <ids>` and `--exclude <ids>`: only these providers, or all but these;
  comma-separated ids such as `hetzner,contabo`
- `--one-per-provider`: only the cheapest matching plan of each provider
- `--limit <n>`: maximum results to show, 1–500 (default `10`)
- `--json`: write JSON only to stdout with a stable field order
- `--markdown`, `--no-links`, `--into <file>`: see below

#### A price table for your README or guide

`--markdown` prints the offers as a Markdown table with the day the prices were checked.
`--into` keeps such a table current inside a file. Mark its place once:

```md
<!-- cloud-pricing:start -->
<!-- cloud-pricing:end -->
```

Then run this whenever the docs are built, or once a week in CI, and commit what changed:

```sh
cloud-pricing find --region eu --cpu 2 --ram 4 --one-per-provider --limit 5 --into README.md
```

Plan names link to their price pages. Whether you link is up to you: `--no-links` leaves out every
link.

### `cloud-pricing compare`

Compare two or more plans side by side:

```sh
cloud-pricing compare <provider>:<plan> <provider>:<plan> [...] [--json]
cloud-pricing compare hetzner:cx33 contabo:cloud-vps-4
```

With exactly two plans it also prints a link to the page that shows them side by
side (`shareUrl` in JSON).

### `cloud-pricing estimate`

```sh
cloud-pricing estimate compose.yaml --region eu --limit 3
```

Adds up the CPU and memory a Docker Compose file declares and lists the cheapest
plans that hold all of it on **one server**.

- Per service it takes the limit (`deploy.resources.limits`, `mem_limit`, `cpus`),
  or the reservation where there is no limit, times the number of copies.
- A service that declares nothing is named and **left out of the total**. To count
  it, say what to assume: `--assume-ram <GiB>` and `--assume-cpu <n>`. Assumed
  figures are marked `(assumed)`.
- Services behind a profile are left out. So are the operating system, Docker
  itself and disk space.
- Variables are filled from your environment and from their defaults; `.env`,
  `include` and `extends` are not read. For those, save the output of
  `docker compose config` to a file and estimate that.
- Also takes `--region`, `--max-eur`, `--available`, `--ipv4`, `--limit` (default `5`)
  and `--json`.

### `cloud-pricing diff`

```sh
terraform plan -out=plan.out
terraform show -json plan.out > plan.json
cloud-pricing diff plan.json [--json] [--markdown]
```

Reads the JSON output of `terraform show -json` and prices server changes (`create`,
`update`, `delete`, and `replace`) in EUR, **net of VAT**:

- Supported server resources: `hcloud_server` (Hetzner), `digitalocean_droplet`
  (DigitalOcean), `vultr_instance` (Vultr), `linode_instance` (Linode),
  `scaleway_instance_server` (Scaleway), `aws_instance` (AWS EC2), and OVHcloud Public Cloud
  (`ovh_cloud_instance`, `ovh_cloud_project_instance`, and `openstack_compute_instance_v2`
  when the provider block sets `auth_url` to OVHcloud's `auth.cloud.ovh.net` or `.us`).
- OVHcloud's own resources carry only an opaque `flavor_id`. Look it up with a flavor data
  source (`ovh_cloud_instance_flavors`, `ovh_cloud_instance_flavor` or
  `ovh_cloud_project_flavors`) and its name is in the plan, so the server is priced. A
  hard-coded id prints `not priced (flavor name not in the plan)`.
- OVHcloud servers are priced by the hour for 730 hours, unless the plan sets
  `billing_period = "monthly"`. For its older sizes (`b2`, `c2`, `r2`, `d2`) the monthly plan
  costs less.
- Other changed resources (volumes, load balancers, S3 buckets, networks, etc.) are
  listed by type and count under **Not covered**; storage and traffic usage are not
  invented from a plan.
- Any size or region known only after apply, marked sensitive, or missing from the
  catalogue is listed as `not priced` and never counted as `0`; the total is marked
  incomplete.
- For each created or grown server, lists up to 3 cheaper confirmed in-stock plans, each
  from another provider, in the same continent with at least the same vCPU and memory, same CPU architecture, and
  same dedicated/shared kind, with measured Geekbench 6 scores where present.
- Reads only resource address, type, size, region, and billing period from
  `resource_changes`, constant provider defaults (`region`, `zone`, `auth_url`), and the
  flavor ids and names that data sources looked up. Other fields such as
  `user_data`, `variables`, and sensitive attributes are ignored and never printed.

## GitHub Action

The Action runs `cloud-pricing diff` on a Terraform plan, writes the result to the job
summary, and keeps one pull request comment up to date when the workflow grants
`pull-requests: write`. It installs nothing and uses no other Action.

- On pull requests from forks or workflows without `pull-requests: write`, it writes
  only the job summary and exits `0`.
- By default (`fail-on-error: 'false'`), an API or network lookup failure writes a note
  to the job summary instead of failing the build.

Example workflow:

```yaml
name: Terraform cost diff
on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  cost-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - name: Generate Terraform plan JSON
        run: |
          terraform init -input=false
          terraform plan -input=false -out=plan.out
          terraform show -json plan.out > plan.json
      - name: Show monthly cost change
        uses: undefined83-org/cloud-pricing@v0
        with:
          plan: plan.json
```

Inputs:

- `plan` (required): path to the `terraform show -json` file
- `github-token` (default `${{ github.token }}`): token for updating the PR comment
- `comment` (default `'true'`): set `'false'` to write only the job summary
- `fail-on-error` (default `'false'`): set `'true'` to fail the step when the price
  lookup fails

## Output notes

- Prices are monthly totals (instance plus separate boot disk and paid IPv4 where
  applicable) in EUR, **net of VAT**.
- IPv4 status is shown for every result (`included`, `X.XX EUR, in the total`, `unavailable`, or
  `unknown`). Unknown IPv4 status is never guessed.
- Measured Geekbench 6 single-core and multi-core scores are shown where we have
  measured the plan ourselves; unmeasured plans print `-` in tables and `null` in JSON
  (never `0` and never estimates).
- Unknown values print `unknown`, never `0`.
- Every result links to its matching offer page on `cloud-pricing.undefined83.com`.
- Plain text fits 80 columns and disables ANSI colour when stdout is not a TTY or
  `NO_COLOR` is set.
- Sends `User-Agent: cloud-pricing/<version> (<where>)` with a 15-second timeout and no
  retries. `<where>` is `terminal`, `script`, `ci` or `action`, so that we can count people's
  use apart from automated runs. Nothing else about you or your machine is sent.

## Exit codes

- `0`: results found (or `--help` / `--version`)
- `1`: API, network, timeout, or response-validation error
- `2`: wrong usage
- `3`: nothing found

## API notes

`cloud-pricing` queries the unkeyed `GET /api/offers` endpoint (`openapi.json`).
`/api/v1/*` endpoints require a customer API key. Each offer carries optional
`ipv4Terms` and optional measured Geekbench 6 `benchmark` scores; older server
responses without those fields still work (IPv4 without `ipv4MonthEur` is treated as
`unknown`, and scores show `-` / `null`).

## Licence

MIT
